// Batch 25, Add a task (the details builder): the day hint keeps "Due" and
// the words it read at every width, the day in one form (F-6), and a bare
// short date at the end ("Fix the gate 12/1") is offered as the due day,
// kept in the title until the person makes it due (F-23). Only the window's
// Add a task: the command line still reads no day from a title.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { dayFromWords, dayLabel, readBareDate, readQuickAdd } from "../src/renderer/edit/days.ts";
import { parseCommand } from "../src/cli/args.ts";
import { launchApp } from "./helpers/window.ts";
import { focused, storeHas, TODAY, TOMORROW } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

const US = "en-US";
const UK = "en-GB";
const THU = "2026-11-12";

test("F-23: a bare short date at the end is offered, kept in the title; a score or one quick add already reads is left to it", () => {
  assert.deepEqual(readBareDate("Fix the gate 12/1", THU, US), { title: "Fix the gate", due: "2026-12-01", words: "12/1" });
  assert.deepEqual(readBareDate("Fix the gate 12/1", THU, UK), { title: "Fix the gate", due: "2027-01-12", words: "12/1" });
  assert.deepEqual(readBareDate("Episode 3/10", THU, US), { title: "Episode", due: "2027-03-10", words: "3/10" });
  // Read by quick add itself (after by, due or on), not a day, or about a day: nothing to offer.
  for (const text of ["Send the forms by 12/1", "Support 24/7", "Split it 50/50", "Call about the 12/1 bill", "Notes from 12/1", "12/1", "Fix the gate"]) {
    assert.equal(readBareDate(text, THU, US), null, text);
  }
  // Quick add's own reading is unchanged (review B12-R1).
  assert.equal(readQuickAdd("Fix the gate 12/1", THU, US), null);
});

test("F-23: the command line still keeps a short date in the title, as before", () => {
  const cli = parseCommand(["add", "Fix the gate 12/1"], new Date(2026, 10, 12, 9, 30));
  assert.ok(cli.name === "add");
  assert.equal(cli.title, "Fix the gate 12/1");
  assert.equal(cli.due ?? null, null);
});

async function size(app: ElectronApplication, page: Page, width: number) {
  await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 640), width);
  await page.waitForFunction((w) => document.body.clientWidth === w, width);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

/** The hint's words, where it and the boxes are, and what is cut. */
function hintNow(page: Page) {
  return page.evaluate(() => {
    const box = (s: string) => {
      const el = document.querySelector<HTMLElement>(s);
      if (!el || el.getClientRects().length === 0) return null;
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) };
    };
    const said = document.querySelector<HTMLElement>(".quick-add-said")!;
    const keep = document.querySelector<HTMLElement>(".quick-add-keep")!;
    return {
      said: said.textContent,
      keep: keep.textContent,
      tip: keep.title,
      saidCut: said.scrollWidth > said.clientWidth,
      keepCut: keep.scrollWidth > keep.clientWidth,
      keepEllipsis: getComputedStyle(keep).textOverflow === "ellipsis",
      hint: box(".quick-add-hint"),
      add: box(".quick-add-input"),
      bar: box("#top"),
    };
  });
}

test("F-6 and F-23: the hint says Due and the words it read at every width, the day in the Due box's form; a bare date waits to be made due", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: (s) => void s.addTask({ kind: "you", via: "command line" }, { title: "Water the plants" }) });
  await firstDrawn(page);
  const input = page.locator(".quick-add-input");
  const day = dayLabel(TOMORROW, TODAY);

  for (const width of [1400, 900, 760, 560]) {
    await size(app, page, width);
    await input.fill("");
    await input.focus();
    const before = (await page.locator(".quick-add-input").boundingBox())!;
    await input.fill("Email Sam tomorrow");
    await page.waitForSelector(".quick-add-hint:not([hidden])");
    const h = await hintNow(page);
    assert.equal(h.said, `Due ${day}`, `${width}: "Due" and the day as the Due box writes it`);
    assert.match(h.keep ?? "", /^Keep "tomorrow"( in the title)?$/, `${width}: the words it read`);
    assert.equal(h.tip, 'Keep "tomorrow" in the title');
    assert.equal(h.saidCut, false, `${width}: the day is whole`);
    // Nothing is cut at any width (the reviewer's R-4; before, the link was cut in the smallest window).
    assert.equal(h.keepCut, false, `${width}: the link is whole`);
    // In the bar, beside the add box, which starts where it did: one line where it fits, else two (the day over
    // the link, R-4), level with the box either way.
    const middle = (r: { top: number; bottom: number }) => (r.top + r.bottom) / 2;
    const lines = Math.round((h.hint!.bottom - h.hint!.top) / 16);
    assert.ok(Math.abs(middle(h.hint!) - middle(h.add!)) <= 1 && (lines === 1 || (lines === 2 && width < 900)), `${width}: level with the box, ${lines} lines`);
    if (lines === 1) assert.ok(h.hint!.top >= h.add!.top && h.hint!.bottom <= h.add!.bottom, `${width}: one line, within the box's height`);
    assert.ok(h.hint!.top >= h.bar!.top && h.hint!.bottom <= h.bar!.bottom, `${width}: inside the bar`);
    assert.ok(h.hint!.left >= h.add!.right, `${width}: clear of the add box`);
    assert.equal(h.add!.left, Math.round(before.x), `${width}: the add box starts where it did`);
    assert.ok(h.add!.right - h.add!.left >= 140, `${width}: and keeps room to type`);
  }

  // A bare short date: offered, not taken. Return keeps the title whole.
  await size(app, page, 900);
  const dec = dayFromWords("12/1", TODAY)!;
  await input.fill("Fix the gate 12/1");
  await page.waitForSelector(".quick-add-hint:not([hidden])");
  let h = await hintNow(page);
  assert.match(h.said ?? "", /^("12\/1" stays in the title\.|Kept "12\/1")$/);
  assert.equal(h.keep, `Make it due ${dayLabel(dec, TODAY)}`);
  await input.press("Enter");
  await storeHas(store, 2, (x) => x.title === "Fix the gate 12/1" && x.due === null, "the title kept whole");

  // Made due with the link: the keys stay in the box, and Return adds it with the day.
  await input.fill("Fix the gate 12/1");
  await page.locator(".quick-add-keep").click();
  h = await hintNow(page);
  assert.equal(h.said, `Due ${dayLabel(dec, TODAY)}`);
  assert.match(await focused(page), /quick-add-input/);
  await input.press("Enter");
  await storeHas(store, 3, (x) => x.title === "Fix the gate" && x.due === dec, "the day as due");

  // A score is never taken unasked.
  await input.fill("Rate the talk 4/5");
  await input.press("Enter");
  await storeHas(store, 4, (x) => x.title === "Rate the talk 4/5" && x.due === null, "the score kept");
});

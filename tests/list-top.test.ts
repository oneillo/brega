// The top bar (Batch 10, builder L): Add a task and Search share one middle
// line with the tab names, and keep room over and under them, clear of the
// bar's line (Batch 18; Batch 16 had them clear of the line but 7 pixels
// higher than the names, and Batch 10's F-21 level with the names but a pixel
// off the line); what quick add understood shows in the bar, in Search's
// place while the add box has the keys, so it covers nothing, stands out in
// dark, and gives the weekday, "Due Fri, Nov 20" (F-34), on one line (the
// review's R-12); while searching, the tab the search started from stays in
// front (F-35). One hidden app per test, on a throwaway folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { addDays, type Store } from "../src/store/index.ts";
import { dayLabel, readQuickAdd } from "../src/renderer/edit/days.ts";
import { launchApp } from "./helpers/window.ts";
import { CLI, rowShown, storeHas, TODAY } from "./window-edit-helpers.ts";

type Box = { left: number; top: number; right: number; bottom: number };

async function size(app: ElectronApplication, page: Page, width: number) {
  await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 640), width);
  await page.waitForFunction((w) => document.body.clientWidth === w, width);
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

/** Where a thing is drawn, or null when it isn't. */
const boxOf = (page: Page, selector: string) =>
  page.evaluate((s) => {
    const el = document.querySelector<HTMLElement>(s);
    if (!el || el.getClientRects().length === 0) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  }, selector);
const meets = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** WCAG's contrast between two rgb() colours. */
function contrast(a: string, b: string): number {
  const lum = (c: string) => {
    const [r, g, bl] = c.match(/[\d.]+/g)!.slice(0, 3).map((v) => {
      const x = Number(v) / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const someTasks = (store: Store) => {
  store.addTask(CLI, { title: "Call the bank", due: TODAY });
  store.addTask(CLI, { title: "Plan the trip", due: addDays(TODAY, 1) });
  store.finishTask(CLI, store.addTask(CLI, { title: "Pay the electricity bill", due: TODAY }).id, "Paid.");
};

test("Add a task and Search share one middle line with the tab names, with room over and under them, at every window size, light and dark, with and without Increase contrast", async (t) => {
  const { app, page } = await launchApp(t, { prepare: someTasks });
  await rowShown(page, 1);
  // From the smallest window (no pane) through the narrowest pane and the usual one to very wide ones, low and tall.
  for (const [width, height] of [[560, 400], [761, 640], [900, 640], [1000, 400], [1280, 800], [2560, 1440]] as const) {
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
    await page.waitForFunction(([w, h]) => document.body.clientWidth === w && innerHeight === h, [width, height]);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    for (const scheme of ["light", "dark"] as const) {
      for (const contrast of ["no-preference", "more"] as const) {
        await page.emulateMedia({ colorScheme: scheme, contrast });
        const where = `${width} by ${height}, ${scheme}${contrast === "more" ? ", Increase contrast" : ""}`;
        const bar = (await boxOf(page, "#top"))!;
        const lineWidth = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById("top")!).borderBottomWidth));
        assert.equal(lineWidth, 1, `${where}: the bar has its line`);
        const line = bar.bottom - lineWidth;
        // The tab names, the one in front and the three behind it: each name's middle, and each tab's top.
        const tabs = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>("#tabs .tab")].map((tab) => {
            const name = tab.querySelector(".tab-name")!.getBoundingClientRect();
            const r = tab.getBoundingClientRect();
            return { key: tab.dataset.tab!, front: tab.getAttribute("aria-selected") === "true", middle: (name.top + name.bottom) / 2, top: r.top, left: r.left };
          }),
        );
        assert.equal(tabs.length, 4, `${where}: four tabs (Decisions since Batch 36)`);
        assert.equal(tabs.filter((x) => x.front).length, 1, `${where}: one in front`);
        // The grid: the tabs start 16 in from the window's edge and stand level, the same room over each.
        assert.equal(tabs[0]!.left - bar.left, 16, `${where}: the first tab 16 in from the edge`);
        const tops = tabs.map((x) => x.top);
        assert.equal(Math.max(...tops), Math.min(...tops), `${where}: the tabs' tops are level (${tops.join(", ")})`);
        assert.ok(tops[0]! - bar.top >= 8, `${where}: room over the tabs (${tops[0]! - bar.top})`);
        const boxes: number[] = [];
        for (const field of [".quick-add-input", ".search-input"]) {
          const box = (await boxOf(page, field))!;
          const middle = (box.top + box.bottom) / 2;
          boxes.push(middle);
          for (const tab of tabs) assert.ok(Math.abs(middle - tab.middle) <= 1, `${field} at ${where}: its middle ${middle}, ${tab.key}'s name ${tab.middle}`);
          const over = box.top - bar.top;
          const under = line - box.bottom;
          assert.ok(under >= 6, `${field} at ${where}: ${under} from the line`);
          assert.ok(over >= 6, `${field} at ${where}: ${over} from the bar's top`);
          // The focus ring, 2 out and 2 thick, stays clear of the line too.
          assert.ok(box.bottom + 4 <= line, `${field} at ${where}: its ring reaches the line`);
        }
        assert.equal(boxes[0], boxes[1], `${where}: the two boxes are level`);
      }
    }
    await page.emulateMedia({ colorScheme: "light", contrast: "no-preference" });
  }
});

test("the tab names stand on one middle line, whichever tab is in front, level with the boxes", async (t) => {
  const { app, page } = await launchApp(t, { prepare: someTasks });
  await rowShown(page, 1);
  for (const width of [560, 900, 1280]) {
    await size(app, page, width);
    for (const front of ["tasks", "review", "decisions", "done"]) {
      await page.click(`.tab[data-tab='${front}']`);
      await page.waitForFunction((k) => document.getElementById("view")!.dataset.tab === k, front);
      for (const scheme of ["light", "dark"] as const) {
        for (const contrast of ["no-preference", "more"] as const) {
          await page.emulateMedia({ colorScheme: scheme, contrast });
          const where = `${width}, ${front} in front, ${scheme}${contrast === "more" ? ", Increase contrast" : ""}`;
          const m = await page.evaluate(() => {
            const middle = (r: DOMRect) => (r.top + r.bottom) / 2;
            return {
              names: [...document.querySelectorAll<HTMLElement>("#tabs .tab")].map((tab) => `${tab.dataset.tab}:${middle(tab.querySelector(".tab-name")!.getBoundingClientRect())}`),
              box: middle(document.querySelector(".quick-add-input")!.getBoundingClientRect()),
            };
          });
          const middles = m.names.map((n) => Number(n.split(":")[1]));
          assert.equal(Math.max(...middles), Math.min(...middles), `${where}: the names are level (${m.names.join(", ")})`);
          assert.equal(middles[0], m.box, `${where}: and level with the boxes (${m.box})`);
        }
      }
    }
  }
  await page.emulateMedia({ colorScheme: "light", contrast: "no-preference" });
});

test("quick add's hint takes Search's place while the person types a day: it covers nothing, the add box stays put, it stands out in dark, and gives the weekday", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: someTasks });
  await rowShown(page, 1);
  const box = page.locator(".quick-add-input");
  const due = readQuickAdd("Call the plumber fri", TODAY)!.due;
  for (const width of [560, 760, 761, 900]) {
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await size(app, page, width);
      const where = `${width}, ${scheme}`;
      await box.focus();
      const before = (await boxOf(page, ".quick-add-input"))!;
      const search = (await boxOf(page, ".search-input"))!;
      const below = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("#view button, #view input, #view label, #detail button, #detail-none p")]
          .filter((el) => el.getClientRects().length > 0)
          .map((el) => {
            const r = el.getBoundingClientRect();
            return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
          }),
      );
      assert.ok(below.length >= 4, `${where}: the list's controls are drawn`);

      await box.fill("Call the plumber fri");
      await page.waitForSelector(".quick-add-hint:not([hidden])");
      // One line (Batch 10 review, R-12); the link's whole words in its tooltip. Always "Due", the day as the Due box
      // writes it, and the words read (Batch 25, F-6): only "in the title" goes where the room is short.
      const day = dayLabel(due, TODAY);
      const forms = [
        [`Due ${day}`, 'Keep "fri" in the title'],
        [`Due ${day}`, 'Keep "fri"'],
        // Where even that doesn't fit on one line: on two, the date without its weekday last (the reviewer's R-4).
        [`Due ${day.replace(/^\w+, /, "")}`, 'Keep "fri"'],
      ];
      const words = [await page.locator(".quick-add-said").textContent(), await page.locator(".quick-add-keep").textContent()];
      assert.ok(forms.some((f) => f[0] === words[0] && f[1] === words[1]), `${where}: ${words.join(" · ")}`);
      assert.equal(await page.locator(".quick-add-keep").getAttribute("title"), 'Keep "fri" in the title');
      assert.equal(await boxOf(page, ".search-input"), null, `${where}: Search gives the hint its place`);
      const hint = (await boxOf(page, ".quick-add-hint"))!;
      const bar = (await boxOf(page, "#top"))!;
      assert.ok(hint.top >= bar.top && hint.bottom <= bar.bottom, `${where}: the hint is inside the bar (${hint.top} to ${hint.bottom})`);
      // Its words go where Search was, ending where Search ends. Where Search's room is short, the add box gives up
      // some of its own, keeping its start and room to type (Batch 25, F-6; before, L-1 kept its width).
      const after = (await boxOf(page, ".quick-add-input"))!;
      assert.deepEqual([after.left, after.top, after.bottom], [before.left, before.top, before.bottom], `${where}: the add box doesn't move`);
      assert.ok(after.right <= before.right && after.right - after.left >= 140, `${where}: its end moves in at most to leave room to type`);
      assert.ok(hint.right - hint.left >= search.right - search.left - 0.5, `${where}: the hint has at least Search's room`);
      assert.ok(Math.abs(hint.right - search.right) <= 0.5 && Math.abs(hint.left - after.right - 8) <= 0.5, `${where}: in Search's place`);
      for (const other of [after, (await boxOf(page, "#tabs"))!, ...below]) assert.equal(meets(hint, other), false, `${where}: the hint covers nothing`);
      const cut = await page.evaluate(() => {
        const isCut = (el: HTMLElement) => el.scrollWidth > el.clientWidth;
        const keep = document.querySelector<HTMLElement>(".quick-add-keep")!;
        const tools = document.getElementById("tools")!.getBoundingClientRect().width;
        const hint = document.querySelector<HTMLElement>(".quick-add-hint")!.getBoundingClientRect().width;
        return { day: isCut(document.querySelector<HTMLElement>(".quick-add-said")!), keep: isCut(keep), ellipsis: getComputedStyle(keep).textOverflow, roomLeft: tools - 148 - hint };
      });
      // The day and the link are whole at every width, the smallest window and the narrowest pane too (Batch 25,
      // F-6; the reviewer's R-4: below the usual window the link used to be cut).
      assert.equal(cut.day, false, `${where}: the day is whole`);
      assert.equal(cut.keep, false, `${where}: its words are whole (${cut.roomLeft} left)`);
      // A longer word read, as in "next week": "Due" and the quoted word whole too, still inside the bar, covering nothing.
      await box.fill("Call the plumber next week");
      await page.waitForFunction(() => document.querySelector(".quick-add-keep")?.textContent?.includes("next week"));
      const long = await page.evaluate(() => {
        const isCut = (el: HTMLElement) => el.scrollWidth > el.clientWidth;
        const said = document.querySelector<HTMLElement>(".quick-add-said")!;
        const keep = document.querySelector<HTMLElement>(".quick-add-keep")!;
        return { said: said.textContent, keep: keep.textContent, cut: isCut(said) || isCut(keep) };
      });
      assert.match(long.said ?? "", /^Due /, `${where}: "Due"`);
      assert.match(long.keep ?? "", /^Keep "next week"/, `${where}: the word read`);
      assert.equal(long.cut, false, `${where}: nothing cut: ${long.said} · ${long.keep}`);
      const longHint = (await boxOf(page, ".quick-add-hint"))!;
      assert.ok(longHint.top >= bar.top && longHint.bottom <= bar.bottom, `${where}: inside the bar (${longHint.top} to ${longHint.bottom})`);
      for (const other of [(await boxOf(page, ".quick-add-input"))!, (await boxOf(page, "#tabs"))!, ...below]) assert.equal(meets(longHint, other), false, `${where}: the longer hint covers nothing`);
      await box.fill("Call the plumber fri");
      await page.waitForFunction(() => document.querySelector(".quick-add-keep")?.textContent?.includes('"fri"'));
      const colours = await page.evaluate(() => ({
        said: getComputedStyle(document.querySelector(".quick-add-said")!).color,
        keep: getComputedStyle(document.querySelector(".quick-add-keep")!).color,
        bar: getComputedStyle(document.getElementById("top")!).backgroundColor,
      }));
      assert.ok(contrast(colours.said, colours.bar) >= 7, `${where}: the day stands out (${contrast(colours.said, colours.bar).toFixed(1)})`);
      assert.ok(contrast(colours.keep, colours.bar) >= 4.5, `${where}: so does the link (${contrast(colours.keep, colours.bar).toFixed(1)})`);

      // The person leaves the box: Search is back, and the hint with it when they come back.
      await box.evaluate((el) => el.blur());
      assert.equal(await page.locator(".quick-add-hint").isVisible(), false, `${where}: the hint goes with the keys`);
      assert.deepEqual(await boxOf(page, ".search-input"), search, `${where}: Search is back where it was`);
      await box.focus();
      assert.equal(await page.locator(".quick-add-hint").isVisible(), true, `${where}: and is back with them`);
      await box.fill("");
      assert.equal(await page.locator(".quick-add-hint").isVisible(), false);
      assert.notEqual(await boxOf(page, ".search-input"), null);
    }
  }
  // The link in the hint still keeps the words, with the keys staying in the box.
  await box.fill("Call the plumber fri");
  await page.locator(".quick-add-keep").click();
  // In Search's room at 900 (Batch 11's last look, L-1), the shorter words for it.
  assert.match((await page.locator(".quick-add-said").textContent()) ?? "", /^("fri" stays in the title\.|Kept "fri")$/);
  await box.press("Enter");
  // Two tasks were made in the setup and a done one: this is the fourth.
  await storeHas(store, 4, (x) => x.title === "Call the plumber fri" && x.due === null, "the title kept whole");
});

test("while searching, the tab the search started from stays in front, and Escape goes back to it", async (t) => {
  const { page } = await launchApp(t, { prepare: someTasks });
  await rowShown(page, 1);
  const front = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#tabs [aria-selected='true']")].map((tab) => tab.dataset.tab));
  for (const from of ["review", "done"]) {
    await page.click(`.tab[data-tab='${from}']`);
    await page.waitForFunction((k) => document.getElementById("view")!.dataset.tab === k, from);
    await page.locator(".search-input").fill("bank");
    await page.waitForSelector(".group[data-group='found'] .row");
    assert.deepEqual(await front(), [from], `from ${from}: its tab stays in front`);
    await page.locator(".search-input").press("Escape");
    await page.waitForFunction((k) => document.getElementById("view")!.dataset.tab === k, from);
    assert.deepEqual(await front(), [from]);
  }
});

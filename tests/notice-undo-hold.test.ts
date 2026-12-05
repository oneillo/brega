// Batch 12, item 3: the notice's Undo button within reach. Pointing at a
// notice keeps it up until the pointer leaves, and a click on its words
// still goes through to what is under them. Tab reaches Undo, with the
// window's ring and a name VoiceOver reads; the keys on it keep the notice
// up, and Return on it undoes and puts the keys back where they were. At the
// smallest window, with a task open or not, the button keeps the notice
// inside the window: in the list's corner, or with a task open over the
// details' foot and clear of the list (Batch 13, item 3). The
// real app, hidden, on a throwaway folder, with the page's clock moved on
// instead of waited for.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { NOTICE_MS } from "../src/renderer/shell/shell.ts";
import { axTree, nodeFor } from "./helpers/access-tree.ts";
import { launchApp } from "./helpers/window.ts";
import { hasUndo, saysWithUndo } from "./notice-undo-helpers.ts";
import { notice, noticeSays, openTask, rowOf, storeHas, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";
import { window as YOU } from "./helpers/store-setup.ts";

async function size(app: ElectronApplication, page: Page, width: number) {
  await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 640), width);
  await page.waitForFunction((w) => document.body.clientWidth === w, width);
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

/** The middle of an element's box. */
const middle = (page: Page, selector: string) =>
  page.evaluate((s) => {
    const r = document.querySelector(s)!.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, selector);

test("pointing at a notice keeps it up until the pointer leaves, then it goes; a click on its words still goes through", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: (s) => void s.addTask(YOU, { title: "Call the bank", due: TODAY }) });
  await firstDrawn(page);
  await size(app, page, 900);
  await page.clock.install();
  await rowOf(page, 1).locator(".row-done").click();
  assert.ok(await saysWithUndo(page, 'Marked "Call the bank" done.'));
  await storeHas(store, 1, (x) => x.status === "done", "done");

  // Only the button takes a click: under the words is what the notice floats over.
  const through = await page.evaluate(() => {
    const at = (el: Element) => {
      const r = el.getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    };
    const notice = document.getElementById("notice")!;
    return { words: notice.contains(at(notice.querySelector(".notice-words")!)), button: at(notice.querySelector(".notice-undo")!)?.className };
  });
  assert.deepEqual(through, { words: false, button: "notice-undo" });

  // The pointer on its words: it stays.
  const words = await middle(page, "#notice .notice-words");
  await page.mouse.move(words.x, words.y);
  await page.clock.fastForward(60_000);
  assert.equal(await notice(page), 'Marked "Call the bank" done.', "it stays while pointed at");
  assert.ok(await hasUndo(page));

  // The pointer leaves: it goes as one just said does.
  await page.mouse.move(20, 20);
  await page.clock.fastForward(NOTICE_MS - 1_000);
  assert.equal(await notice(page), 'Marked "Call the bank" done.', "still there a second short");
  await page.clock.fastForward(1_100);
  assert.equal(await notice(page), "", "gone");
});

test("Tab reaches Undo, with a ring and a name VoiceOver reads; the keys on it keep the notice up; Return undoes and the keys go back", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: (s) => void s.addTask(YOU, { title: "Call the bank", due: TODAY }) });
  await firstDrawn(page);
  await size(app, page, 900);
  await page.clock.install();
  await rowOf(page, 1).locator(".row-done").click();
  assert.ok(await saysWithUndo(page, 'Marked "Call the bank" done.'));

  // From the divider, the last stop before it, Tab lands on Undo: the window's ring shows it.
  await page.focus("#divider");
  await page.keyboard.press("Tab");
  const on = await page.evaluate(() => {
    const el = document.activeElement!;
    const s = getComputedStyle(el);
    return { className: el.className, ring: el.matches(":focus-visible") ? `${s.outlineStyle} ${s.outlineWidth}` : "none" };
  });
  assert.deepEqual(on, { className: "notice-undo", ring: "solid 2px" });
  const node = await nodeFor(page, await axTree(page), "#notice .notice-undo");
  assert.deepEqual([node?.role, node?.name, node?.description], ["button", "Undo", 'Marked "Call the bank" done.'], "VoiceOver says Undo, and what it is about");

  // The keys on it: it stays.
  await page.clock.fastForward(60_000);
  assert.ok(await hasUndo(page), "it stays while the keys are on it");

  // Return presses it: the finish is taken back, and the keys are back on the divider, where they came from.
  await page.keyboard.press("Enter");
  await noticeSays(page, 'Undid marking "Call the bank" done.');
  await storeHas(store, 1, (x) => x.status === "open", "the finish taken back");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "divider", "the keys went back where they were");

  // Again, then the keys leave it: it goes as one just said does.
  await rowOf(page, 1).locator(".row-done").click();
  assert.ok(await saysWithUndo(page, 'Marked "Call the bank" done.'));
  await page.focus("#divider");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "divider");
  await page.clock.fastForward(NOTICE_MS + 100);
  assert.equal(await notice(page), "", "gone once the keys left it");
});

test("at the smallest window, with a task open or none, Undo keeps the notice inside the window: in the list's corner with none open, over the details' foot with one open, clear of the list", async (t) => {
  const long = "Renew the passports for the whole family before the summer trip to Rincón";
  const { app, page } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(YOU, { title: long, due: TODAY });
      s.addTask(YOU, { title: "Call the bank", due: TODAY });
    },
  });
  await firstDrawn(page);
  await size(app, page, 560);

  /** Where the notice and its button sit, and the details' left edge if they show. */
  const place = () =>
    page.evaluate(() => {
      const box = (el: Element | null) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) };
      };
      const detail = document.getElementById("detail")!;
      return {
        notice: box(document.getElementById("notice"))!,
        button: box(document.querySelector("#notice .notice-undo"))!,
        detail: detail.hidden ? null : box(detail),
        window: { width: document.body.clientWidth, height: document.body.clientHeight },
      };
    });
  const inside = (p: Awaited<ReturnType<typeof place>>, what: string) => {
    assert.ok(p.notice.left >= 16 && p.notice.right <= p.window.width - 16, `${what}: inside the window (${JSON.stringify(p.notice)})`);
    assert.ok(p.notice.bottom <= p.window.height - 16, `${what}: above the window's foot`);
    const b = p.button;
    assert.ok(b.left >= p.notice.left && b.right <= p.notice.right && b.top >= p.notice.top && b.bottom <= p.notice.bottom, `${what}: the button inside the notice`);
    // Since Batch 13 (item 3), the list beside an open task at this size is too
    // narrow for a notice: it sits over the details' foot, clear of the list.
    if (p.detail) assert.ok(p.notice.left >= p.detail.left + 16, `${what}: over the details, clear of the list (${p.notice.left}, the details at ${p.detail.left})`);
  };

  // No task open: the list has the window.
  await rowOf(page, 1).locator(".row-done").click();
  assert.ok(await saysWithUndo(page, /^Marked "Renew the passports/));
  inside(await place(), "no task open");

  // A task open: the pane beside the narrow list.
  await openTask(page, 2);
  await page.locator("#detail .task-actions").getByRole("button", { name: "Mark done" }).click();
  assert.ok(await saysWithUndo(page, 'Marked "Call the bank" done.'));
  const open = await place();
  assert.ok(open.detail !== null, "the details show");
  inside(open, "a task open");
});

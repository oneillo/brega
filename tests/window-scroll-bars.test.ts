// Scroll bars (Batch 16). The tests' window shows scroll bars only while
// scrolling, as on a Mac with a trackpad, whatever is plugged in: the
// widths they measure don't move with the Mac's devices
// (OVERLAY_SCROLL_BARS in helpers/window.ts). And Brega itself, with the
// 15-pixel bars a Mac with only a mouse shows: at the smallest window and a
// wide one, light and dark, a task open and none, the whole window never
// scrolls, no controls overlap, no words are cut, and Add a task starts
// where the details do. Batch 10's sweep (list-sweep.test.ts) looks at
// every width with the usual bars; this looks at the two ends with a mouse's.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import type { Store } from "../src/store/index.ts";
import { launchApp } from "./helpers/window.ts";
import { TODAY } from "./window-edit-helpers.ts";
import { window as YOU } from "./helpers/store-setup.ts";

/** How wide a scroll bar is in this window: 0 where it shows only while scrolling. */
const barWidth = (page: Page) =>
  page.evaluate(() => {
    const box = Object.assign(document.createElement("div"), { id: "bar-test" });
    box.style.cssText = "position:fixed;top:0;left:0;width:100px;height:100px;overflow:scroll";
    document.body.append(box);
    const width = box.offsetWidth - box.clientWidth;
    box.remove();
    return width;
  });

/** Enough tasks for the list to scroll, and one with notes long enough for its details to. */
function fill(store: Store): number {
  for (let i = 1; i <= 24; i++) store.addTask(YOU, { title: `Errand number ${i} for the week ahead`, due: TODAY });
  const notes = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of what to say to the landlord about the boiler.`).join("\n");
  return store.addTask(YOU, { title: "Write the long reply to the landlord about the broken boiler", due: TODAY, notes }).id;
}

async function size(app: ElectronApplication, page: Page, width: number, height: number) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/** What is wrong with the window as it stands. */
const scan = (page: Page) =>
  page.evaluate(() => {
    const problems: string[] = [];
    const name = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${[...el.classList].map((c) => `.${c}`).join("")} "${(el.textContent ?? "").trim().slice(0, 30)}"`;
    const shown = (el: Element) => {
      const s = getComputedStyle(el);
      return el.getClientRects().length > 0 && s.visibility !== "hidden" && Number(s.opacity) > 0;
    };
    /** The part of an element that can be seen, inside every box around it that clips, and the window. */
    const seen = (el: Element) => {
      const r = el.getBoundingClientRect();
      let [l, t, rr, b] = [r.left, r.top, r.right, r.bottom];
      for (let a = el.parentElement; a; a = a.parentElement) {
        const s = getComputedStyle(a);
        if (s.overflowX === "visible" && s.overflowY === "visible") continue;
        const c = a.getBoundingClientRect();
        [l, t, rr, b] = [Math.max(l, c.left), Math.max(t, c.top), Math.min(rr, c.right), Math.min(b, c.bottom)];
      }
      [l, t, rr, b] = [Math.max(l, 0), Math.max(t, 0), Math.min(rr, innerWidth), Math.min(b, innerHeight)];
      return rr - l > 0.5 && b - t > 0.5 ? { l, t, r: rr, b } : null;
    };
    // The whole window never scrolls: only the list and the details do.
    const page = document.documentElement;
    if (page.scrollHeight > page.clientHeight + 1 || page.scrollWidth > page.clientWidth + 1)
      problems.push(`the whole window scrolls (${page.scrollWidth} by ${page.scrollHeight} in ${page.clientWidth} by ${page.clientHeight})`);
    // No two controls overlap (one inside another is fine).
    const controls = [...document.querySelectorAll("button, input, select, textarea, a[href], [role='separator'], .row-tag, .row-who, .row-due, .row-by")]
      .filter((el) => !el.closest("#notice") && shown(el))
      .map((el) => ({ el, box: seen(el)! }))
      .filter((c) => c.box !== null);
    for (let i = 0; i < controls.length; i++) {
      for (let j = i + 1; j < controls.length; j++) {
        const [a, b] = [controls[i]!, controls[j]!];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const within = (x: typeof a.box, y: typeof a.box) => x.l >= y.l - 0.5 && x.r <= y.r + 0.5 && x.t >= y.t - 0.5 && x.b <= y.b + 0.5;
        const field = (el: Element) => el.matches("input, textarea, select");
        if (a.el.parentElement === b.el.parentElement && ((field(a.el) && within(b.box, a.box)) || (field(b.el) && within(a.box, b.box)))) continue;
        const across = Math.min(a.box.r, b.box.r) - Math.max(a.box.l, b.box.l);
        const down = Math.min(a.box.b, b.box.b) - Math.max(a.box.t, b.box.t);
        if (across > 0.5 && down > 0.5) problems.push(`${name(a.el)} overlaps ${name(b.el)}`);
      }
    }
    // No words cut but by "…".
    for (const el of document.querySelectorAll("body *")) {
      if (el.closest("#notice") || ["INPUT", "TEXTAREA", "SELECT", "OPTION", "SCRIPT", "STYLE"].includes(el.tagName)) continue;
      if (![...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "") || !shown(el)) continue;
      const s = getComputedStyle(el);
      if (s.clipPath !== "none" && el.getBoundingClientRect().width <= 1) continue;
      if (s.display !== "inline" && el.scrollWidth > el.clientWidth + 1 && s.textOverflow !== "ellipsis") problems.push(`${name(el)} runs past its box`);
      const box = seen(el);
      const r = el.getBoundingClientRect();
      if (box && (r.right > box.r + 1 || r.left < box.l - 1) && s.textOverflow !== "ellipsis") problems.push(`${name(el)} is cut at the side`);
    }
    // Nothing scrolls sideways.
    for (const id of ["view", "detail", "top"]) {
      const el = document.getElementById(id)!;
      if (shown(el) && el.scrollWidth > el.clientWidth + 1) problems.push(`#${id} scrolls sideways`);
    }
    // Add a task starts where the open task's fields do.
    const fields = document.getElementById("detail-fields");
    if (fields && shown(fields)) {
      const [add, column] = [document.querySelector(".quick-add-input")!.getBoundingClientRect().left, fields.getBoundingClientRect().left];
      if (Math.abs(add - column) > 0.5) problems.push(`Add a task starts at ${add}, the details at ${column}`);
    }
    return problems;
  });

test("the tests' window shows scroll bars only while scrolling, whatever mouse or trackpad the Mac has", async (t) => {
  const { page } = await launchApp(t);
  assert.equal(await barWidth(page), 0);
});

test("with a mouse's scroll bars, at the smallest window and a wide one, light and dark: the whole window never scrolls, nothing overlaps or is cut, and Add a task starts over the details", async (t) => {
  let long = 0;
  const { app, page } = await launchApp(t, { alwaysShowScrollBars: true, prepare: (s) => void (long = fill(s)) });
  await page.waitForSelector(`#view .row[data-task-id='${long}']`);
  assert.equal(await barWidth(page), 15, "a mouse's scroll bars take room");
  const problems: string[] = [];
  // The smallest window the app allows (src/main/main.ts), and a wide one.
  for (const [width, height] of [[560, 400], [1600, 900]] as const) {
    await size(app, page, width, height);
    for (const open of [false, true]) {
      if (open) {
        await page.click(`#view .row[data-task-id='${long}'] .row-title`);
        await page.locator("#detail").waitFor({ state: "visible" });
        await page.evaluate(() => new Promise(requestAnimationFrame));
      }
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        for (const problem of await scan(page)) problems.push(`${width} by ${height}, ${open ? "a task open" : "none open"}, ${scheme}: ${problem}`);
      }
    }
    await page.emulateMedia({ colorScheme: "light" });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Escape");
    await page.locator("#detail").waitFor({ state: "hidden" });
  }
  assert.deepEqual(problems.slice(0, 20), [], `${problems.length} problems`);
});

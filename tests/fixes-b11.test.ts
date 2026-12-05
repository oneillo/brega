// What Batch 11's review (R-) and last look (L-) found, fixed, in two hidden
// apps on throwaway folders:
// - Review, the menu and the tabs: quick add's hint for a long day word fits
//   Search's room, the add box as it was (L-1); the Review tab's name for VoiceOver fits
//   finished work too (R-2); on a task waiting for the person's OK the Task menu greys
//   what would change it, and the notice names no keys (R-3); Command-1 to 3
//   with the keys on a tab move them to the tab in front (R-6); the hand-off's
//   task name in the box with Approve reads as quoted (L-8); Down in Search
//   goes to the first result, and Return there opens it (L-7).
// - The smallest window: Space on the notes opens their box and types nothing
//   (R-1); a trail line's words wrap instead of being cut (L-14); Search's words
//   keep a gap before its clear button (L-13); and the divider's grip shows
//   with the keys on it, at every size (L-6).
// - Help: what a run nobody watched is, and that no agent can be started on
//   a task waiting for the person's OK (R-4); most keys, not all, are in a menu (R-5);
//   Escape as it behaves (R-7, in tests/help-keys.test.ts); Down in Search (L-7).
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { dayLabel } from "../src/renderer/edit/days.ts";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { reviewTabName } from "../src/renderer/lists/words.ts";
import { axTree, nodeFor } from "./helpers/access-tree.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { unwatchedRun } from "./security-window-helpers.ts";
import { OWN } from "./window-agents-helpers.ts";
import { CLI, noticeSays, openTask, rowShown, taskIn, TODAY, TOMORROW } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

async function size(app: ElectronApplication, page: Page, width: number, height: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction((w) => document.body.clientWidth === w, width);
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

/** Whether the keys are on what `selector` finds. */
const keysOn = (page: Page, selector: string) => page.evaluate((s) => document.activeElement !== null && document.activeElement === document.querySelector(s), selector);
const keysTo = (page: Page, selector: string, what: string) => eventually(() => keysOn(page, selector), 5_000, `the keys on ${what}`);
const where = (page: Page) => page.evaluate(() => (document.activeElement === document.body ? "nowhere" : (document.activeElement?.outerHTML.slice(0, 100) ?? "nowhere")));
const row = (id: number) => `#view .row[data-task-id="${id}"]`;
const openId = (page: Page) => page.evaluate(() => (document.getElementById("detail")!.hidden ? null : Number(document.querySelector<HTMLElement>("#detail-fields .edit")?.dataset.taskId ?? -1)));

const ITEMS = ["open-task", "close-task", "next-task", "previous-task", "start", "mark-done", "drop", "defer-tomorrow", "defer-week", "defer-day"];
/** Which of the Task menu's items can be chosen, once they are `want`. */
async function menuIs(app: ElectronApplication, want: string[], what: string): Promise<void> {
  const enabled = () => app.evaluate(({ Menu }, ids) => ids.filter((id) => Menu.getApplicationMenu()!.getMenuItemById(id)!.enabled), ITEMS);
  let last: string[] = [];
  try {
    await eventually(async () => JSON.stringify((last = await enabled())) === JSON.stringify(want), 5_000, what);
  } catch {
    assert.deepEqual(last, want, what);
  }
}

/** WCAG's contrast between two rgb() colours. */
function contrast(a: string, b: string): number {
  const lum = (c: string) => {
    const [r, g, bl] = c.match(/[\d.]+/g)!.slice(0, 3).map((v) => {
      const x = Number(v) / 255;
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** The pixels the window draws in `clip`, as [r, g, b] by place inside it. */
async function pixels(page: Page, clip: { x: number; y: number; width: number; height: number }): Promise<(x: number, y: number) => [number, number, number]> {
  const png = (await page.screenshot({ clip })).toString("base64");
  const { width, data } = await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const picture = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = new OffscreenCanvas(picture.width, picture.height);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(picture, 0, 0);
    return { width: picture.width, data: [...ctx.getImageData(0, 0, picture.width, picture.height).data] };
  }, png);
  return (x, y) => {
    const at = (Math.round(y) * width + Math.round(x)) * 4;
    return [data[at]!, data[at + 1]!, data[at + 2]!];
  };
}
const rgb = (css: string) => css.match(/[\d.]+/g)!.slice(0, 3).map(Number) as [number, number, number];
const near = (a: number[], b: number[], by = 24) => a.every((v, i) => Math.abs(v - b[i]!) <= by);

test("Review, the menu and the tabs: the Review tab's name fits finished work; a waiting task greys the menu's changes and the notice names no keys; Command-1 to 3 move the keys to the tab in front; the hand-off's task reads as quoted; Down and Return in Search reach the first result", async (t) => {
  const ids = { own: 0, waiting: 0 };
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => {
      ids.own = s.addTask(CLI, { title: "Call the bank", due: TODAY }).id;
      for (const title of ["Compare the desks", "Sum up the notes"]) s.finishTask(OWN, s.addTask(CLI, { title }).id, "Done it.");
      ids.waiting = s.addTask(unwatchedRun(s).run, { title: "Pay the visa fee" }).id;
    },
  });
  await firstDrawn(page);
  await size(app, page, 900, 640);

  // L-1, as Batch 25 (F-6) changed it: a long day word: the add box keeps its start and room to type, the day keeps "Due" and its weekday, nothing is cut.
  const add = page.locator(".quick-add-input");
  await add.focus();
  const start = (await add.boundingBox())!.x;
  await add.fill("Call the plumber tomorrow");
  await page.waitForSelector(".quick-add-hint:not([hidden])");
  const hint = await page.evaluate(() => ({
    said: document.querySelector(".quick-add-said")!.textContent,
    tip: (document.querySelector(".quick-add-keep") as HTMLElement).title,
    cut: [...document.querySelectorAll<HTMLElement>(".quick-add-hint > *")].filter((el) => el.scrollWidth > el.clientWidth).length,
  }));
  const after = (await add.boundingBox())!;
  assert.deepEqual([after.x, after.width >= 140], [start, true], "the add box keeps its start and room to type");
  assert.deepEqual([hint.said, hint.tip, hint.cut], [`Due ${dayLabel(TOMORROW, TODAY)}`, 'Keep "tomorrow" in the title', 0], "Due and the weekday, whole words in the tooltip, nothing cut");
  await add.fill("");

  // R-6: the keys on a tab follow Command-1 to 3 to the tab in front, the one Tab stop.
  await page.focus("#tabs [data-tab='tasks']");
  for (const [key, tab] of [["Meta+Digit4", "done"], ["Meta+Digit3", "decisions"], ["Meta+Digit2", "review"], ["Meta+Digit1", "tasks"], ["Meta+Digit2", "review"]] as const) {
    await page.keyboard.press(key);
    await keysTo(page, `#tabs [data-tab='${tab}'][aria-selected='true'][tabindex='0']`, `the ${tab} tab, in front, after ${key} (they are ${await where(page)})`);
  }

  // R-2: one waiting for the person's OK and two finished by agents: "to look at", not "waiting".
  await rowShown(page, ids.waiting);
  const tab = await nodeFor(page, await axTree(page), "#tabs [data-tab='review']");
  assert.equal(tab?.name, "Review, 3 to look at");
  assert.equal(reviewTabName(2), "Review, 2 to look at");

  // R-3: the waiting row holds the keys: only moving in the list is left in the Task menu.
  const MOVES = ["open-task", "next-task", "previous-task"];
  await page.focus(row(ids.waiting));
  await menuIs(app, MOVES, "the waiting row holds the keys: its changes greyed");
  await page.keyboard.press("t");
  await noticeSays(page, '"Pay the visa fee" waits for your OK. Approve it first.');
  // Open: Close Task too, and still nothing that would change it.
  await page.keyboard.press("Enter");
  await eventually(async () => (await openId(page)) === ids.waiting, 5_000, "the waiting task open");
  await menuIs(app, ["open-task", "close-task", "next-task", "previous-task"], "the waiting task open: its changes greyed");

  // L-8, as Batch 25 (F-26) changed it: the task the run was working on is quoted, by quote marks and its weight, with
  // no chip, which read as a box to type in; never a button's look. Its bar stays, a mark the run can't type (W-5; review R-2).
  const quote = async () =>
    page.evaluate(() => {
      const style = (s: string) => getComputedStyle(document.querySelector(s)!);
      const q = style("#detail .facts-waiting .quoted");
      return {
        chip: q.backgroundColor,
        weight: q.fontWeight,
        colour: q.color,
        box: style("#detail .facts-waiting").backgroundColor,
        button: style("#detail .waiting-approve").backgroundColor,
        edges: [q.borderTopWidth, q.borderRightWidth, q.borderBottomWidth, q.borderLeftWidth],
      };
    });
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const q = await quote();
    assert.equal(q.chip, "rgba(0, 0, 0, 0)", `${scheme}: no fill of its own`);
    assert.notEqual(q.chip, q.button, `${scheme}: not Approve's fill`);
    assert.deepEqual(q.edges, ["0px", "0px", "0px", "2px"], `${scheme}: no edge but its bar`);
    assert.equal(q.weight, "600", `${scheme}: set apart by its weight`);
    assert.ok(contrast(q.colour, q.box) >= 4.5, `${scheme}: its words read on the box (${contrast(q.colour, q.box).toFixed(1)})`);
  }
  await page.emulateMedia({ colorScheme: "light" });

  // Back on the person's own task: its changes are there again.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+Digit1");
  await rowShown(page, ids.own);
  await page.focus(row(ids.own));
  await menuIs(app, ["open-task", "next-task", "previous-task", "mark-done", "drop", "defer-tomorrow", "defer-week", "defer-day"], "the person's own task's row");

  // L-7: Down in Search goes to the first result; Return there opens it, even before the results show.
  const search = page.locator(".search-input");
  await search.fill("bank");
  await page.locator(`.group[data-group="found"] ${row(ids.own).replace("#view ", "")}`).waitFor({ state: "attached" });
  await page.keyboard.press("ArrowDown");
  await keysTo(page, row(ids.own), `the first result, after Down (they are ${await where(page)})`);
  assert.equal(await openId(page), null, "Down opens nothing");
  await search.focus();
  await search.fill("");
  await page.keyboard.type("visa");
  await page.keyboard.press("Enter");
  await eventually(async () => (await openId(page)) === ids.waiting, 5_000, "Return opens the first result");
  await keysTo(page, row(ids.waiting), `the first result's row, after Return (they are ${await where(page)})`);
  assert.equal(taskIn(store, ids.waiting).waitingForOk, true, "opening it approves nothing");
});

test("the smallest window: Space on the notes types nothing; trail lines wrap, never cut; Search's words stop before its clear button; the divider's grip shows with the keys on it at every size", async (t) => {
  const notes = "Ask first.\nSee https://example.com/desks too.";
  let id = 0;
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => {
      id = s.addTask(CLI, { title: "Compare three standing desks", due: TODAY, notes }).id;
      s.addTrailLine(OWN, id, "Compared all three.");
    },
  });
  await firstDrawn(page);
  await size(app, page, 560, 400);
  await openTask(page, id);

  // L-14: who, how and when are whole and apart, on as many lines as they need.
  const trail = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#detail-trail .trail-by")].map((line) => {
      const parts = [...line.children].map((c) => ({ name: c.className, box: c.getBoundingClientRect(), cut: c.scrollWidth > c.clientWidth + 0.5 }));
      const meet = parts.some((a, i) => parts.slice(i + 1).some((b) => a.box.left < b.box.right && b.box.left < a.box.right && a.box.top < b.box.bottom && b.box.top < a.box.bottom));
      return { cut: parts.filter((p) => p.cut).map((p) => p.name), meet, text: line.textContent };
    }),
  );
  // The longest how since "Your session" needs none after it (Batch 26, B-19).
  assert.ok(trail.some((line) => line.text?.includes("at the command line")), "a line long enough to need it");
  for (const line of trail) assert.deepEqual([line.cut, line.meet], [[], false], `whole and apart: ${line.text}`);

  // R-1: Space on the notes opens their box, with nothing typed, held down or not; Escape then saves nothing.
  const lines = store.trail(CLI, id).length;
  await page.focus("#detail-fields .edit-notes-read");
  await page.keyboard.down(" ");
  await keysTo(page, "#detail-fields textarea.edit-notes", `the notes' box, by Space (they are ${await where(page)})`);
  for (let i = 0; i < 3; i++) await page.keyboard.down(" ");
  await page.keyboard.up(" ");
  assert.equal(await page.locator("#detail-fields textarea.edit-notes").inputValue(), notes, "nothing typed");
  await page.keyboard.press("Escape");
  await keysTo(page, row(id), "the task's row, after Escape");
  await page.waitForTimeout(300);
  assert.equal(taskIn(store, id).notes, notes, "the notes as they were");
  assert.equal(store.trail(CLI, id).length, lines, "nothing new on the trail");

  // L-13: words too long for Search end at least 3 pixels before its clear button. They find the open task, so the pane stays and Search is as narrow as it gets.
  const search = page.locator(".search-input");
  await search.fill("standing desks compare three");
  await page.locator(`.group[data-group="found"] ${row(id).replace("#view ", "")}`).waitFor({ state: "attached" });
  assert.equal(await openId(page), id, "the task stays open");
  await page.waitForTimeout(100);
  const box = (await search.boundingBox())!;
  const bg = rgb(await search.evaluate((el) => getComputedStyle(el).backgroundColor));
  const shot = await pixels(page, { x: box.x + 2, y: box.y + 4, width: box.width - 4, height: box.height - 8 });
  const ink = (x: number) => [...Array(Math.round(box.height - 8)).keys()].some((y) => !near(shot(x, y), bg, 60));
  let x = Math.round(box.width - 5);
  while (x > 0 && !ink(x)) x--; // the inner padding
  while (x > 0 && ink(x)) x--; // the clear button
  let gap = 0;
  while (x > 0 && !ink(x)) (gap++, x--);
  assert.ok(gap >= 3 && x > 0, `a gap of ${gap} pixels between the words and the clear button`);
  await search.fill("");
  await page.keyboard.press("Escape");
  await openTask(page, id);

  // At the smallest window the divider can't move, so Tab doesn't stop there (Batch 25, F-19).
  await size(app, page, 560, 400);
  assert.equal(await page.evaluate(() => document.getElementById("divider")!.tabIndex), -1, "no Tab stop at 560 by 400");

  // L-6: the keys on the divider by Tab: its grip, in the accent, on both sides of the line.
  for (const [w, h, scheme] of [[761, 500, "light"], [761, 500, "dark"], [1280, 800, "dark"]] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await size(app, page, w, h);
    await page.focus("#divider");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await keysTo(page, "#divider", "the divider, by Tab");
    const line = (await page.locator("#divider").boundingBox())!;
    const accent = rgb(await page.evaluate(() => getComputedStyle(document.getElementById("divider")!, "::after").backgroundColor));
    const mid = line.y + line.height / 2;
    const grip = await pixels(page, { x: line.x - 6, y: mid - 20, width: 13, height: 40 });
    for (const dx of [-2, 3]) for (const dy of [-12, 0, 12]) {
      assert.ok(near(grip(6 + dx, 20 + dy), accent), `${w} by ${h}, ${scheme}: the grip at ${dx}, ${dy} is ${grip(6 + dx, 20 + dy)}, the accent ${accent}`);
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
});

test("Help says what a run nobody watched is, that no agent can be started on a task waiting for your OK, that most keys are in a menu, and that Down in Search goes to the first result", () => {
  const text = HELP_BODY.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
  for (const words of [
    "Tasks added by a run nobody watched, such as a hand-off, wait in Review",
    "Until you approve one, agents can only read it, and none can be started on it.",
    "Most keys are in a menu",
    "In Search, Down Arrow goes to the first result.",
  ]) {
    assert.ok(text.includes(words), words);
  }
  assert.ok(!/Each key is in a menu|Every key is in a menu/.test(text), "not every key");
});

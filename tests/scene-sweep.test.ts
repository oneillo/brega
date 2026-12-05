// The scene through the sweep's sizes (Batch 12, item 1; the ways of
// tests/list-sweep.test.ts): from the narrowest window with a pane to a very
// wide one, low to tall, with the divider at both ends, light and dark,
// with the person's tasks and on the first run. Wherever the pane has room for it
// the garita shows, whole: inside the pane and the window, at its own
// shape, little, in the middle of the pane with the pane's words over it
// (Batch 16, item 2), and nothing else on it. Where the pane is too low it
// is hidden. Then every scene in the list (Batch 16, item 3), each on its
// day: whole, its drawing inside its own box, every part coloured, light
// and dark, at the smallest pane that shows it and a very wide window, and
// out of VoiceOver's reach and the Tab order. One hidden app a test, on a
// throwaway folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { launchApp } from "./helpers/window.ts";
import { DEFAULT_LIST, MIN_DETAIL } from "../src/renderer/shell/divider.ts";
import { FIRST_DAY, SCENES } from "../src/renderer/shell/scenes.ts";
import { addDays } from "../src/store/index.ts";
import { axTree, nodeFor } from "./helpers/access-tree.ts";
import { clockTo, NOW_ENV, noonOn, sceneIs, sizeTo, someTasks } from "./scene-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

/** The narrowest window with a pane to a very wide one; the lowest window to a tall one. */
const WIDTHS = [761, 1000, 1600, 2560];
const HEIGHTS = [400, 460, 700, 1440];
/** The drawing's viewBox, width over height (scene.svg). */
const SHAPE = 224 / 178;
/** The room in the pane, inside its padding, at or under which the scene hides (scene.css). */
const TOO_LOW = 360;

/** Drag the divider as far as it goes; false when there is no pane. */
async function dividerTo(page: Page, end: "left" | "right", width: number): Promise<boolean> {
  const line = await page.locator("#divider").boundingBox();
  if (!line || line.height === 0) return false;
  const y = line.y + Math.min(300, line.height / 2);
  await page.mouse.move(line.x + line.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(end === "left" ? 0 : width - 1, y, { steps: 3 });
  await page.mouse.up();
  await page.evaluate(() => new Promise(requestAnimationFrame));
  return true;
}

/** What is wrong with the scene where the window stands now. */
const scan = (page: Page, firstRun: boolean) =>
  page.evaluate(
    ([shape, tooLow, first]) => {
      const problems: string[] = [];
      const pane = document.getElementById("detail-none")!;
      const svg = pane.querySelector<SVGSVGElement>(".detail-scene svg");
      if (!svg) return ["there is no scene"];
      const shown = (el: Element) => el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible";
      if (!shown(pane)) return shown(svg) ? ["the scene shows with no pane"] : [];
      const s = getComputedStyle(pane);
      const room = pane.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom);
      if (room <= tooLow) return shown(svg) ? [`the scene shows in a pane with ${room} of room`] : [];
      if (!shown(svg)) return [`the scene is hidden in a pane with ${room} of room`];

      const r = svg.getBoundingClientRect();
      const p = pane.getBoundingClientRect();
      const name = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${[...el.classList].map((c) => `.${c}`).join("")}`;
      // Whole: inside the pane's padding and the window, at its own shape (not squeezed, nothing cut off).
      const inside = r.left >= p.left + 16 - 0.5 && r.right <= p.right - 16 + 0.5 && r.top >= p.top + 12 - 0.5 && r.bottom <= p.bottom - 12 + 0.5;
      if (!inside) problems.push(`the scene (${r.left}, ${r.top} to ${r.right}, ${r.bottom}) runs out of the pane (${p.left}, ${p.top} to ${p.right}, ${p.bottom})`);
      if (r.right > innerWidth || r.bottom > innerHeight || r.left < 0 || r.top < 0) problems.push("the scene runs out of the window");
      if (Math.abs(r.width / r.height - shape) > 0.02) problems.push(`the scene is ${r.width} by ${r.height}, not its own shape`);
      // Little: a third of the room at most, and never over 180.
      if (r.height > Math.min(180, room / 3) + 0.5) problems.push(`the scene is ${r.height} high in ${room} of room`);
      // In the middle of the pane, both ways: under the words, 24 down from them, the two together;
      // or on the first run, where the words are hidden, alone (Batch 16, item 2).
      const words = pane.querySelector(".detail-none-words")!;
      const w = words.getBoundingClientRect();
      const across = (p.left + p.right) / 2;
      const down = (p.top + p.bottom) / 2;
      if (Math.abs((r.left + r.right) / 2 - across) > 1) problems.push(`the scene is off the middle across: ${(r.left + r.right) / 2} in a pane whose middle is ${across}`);
      if (first) {
        if (shown(words)) problems.push("the pane's words show on the first run");
        if (Math.abs((r.top + r.bottom) / 2 - down) > 1) problems.push(`on the first run the scene is off the middle down: ${(r.top + r.bottom) / 2}, the pane's ${down}`);
      } else {
        if (!shown(words)) problems.push("the pane's words are hidden");
        if (Math.abs(r.top - (w.bottom + 24)) > 1) problems.push(`the scene is ${r.top - w.bottom} under the words, not 24`);
        if (Math.abs((w.left + w.right) / 2 - across) > 1) problems.push("the words are off the middle across");
        if (Math.abs((w.top + r.bottom) / 2 - down) > 1) problems.push(`the words and the scene are off the middle down: ${(w.top + r.bottom) / 2}, the pane's ${down}`);
      }
      // Nothing else on it: every element shown in the window but the scene's own, the boxes it is in, and the notice.
      for (const el of document.querySelectorAll("body *")) {
        if (el.contains(svg) || svg.contains(el) || el.closest("#notice") || !shown(el)) continue;
        for (const b of el.getClientRects()) {
          const across = Math.min(b.right, r.right) - Math.max(b.left, r.left);
          const down = Math.min(b.bottom, r.bottom) - Math.max(b.top, r.top);
          if (across > 0.5 && down > 0.5) problems.push(`${name(el)} is on the scene`);
        }
      }
      return problems;
    },
    [SHAPE, TOO_LOW, firstRun] as const,
  );

async function sweep(app: ElectronApplication, page: Page, firstRun: boolean): Promise<{ problems: string[]; shown: number; hidden: number }> {
  const problems = new Set<string>();
  let shown = 0;
  let hidden = 0;
  for (const width of WIDTHS) {
    for (const height of HEIGHTS) {
      await sizeTo(app, page, width, height);
      for (const end of ["left", "right"] as const) {
        const pane = await dividerTo(page, end, width);
        for (const scheme of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme: scheme });
          for (const problem of await scan(page, firstRun)) problems.add(`${width} by ${height}, divider ${pane ? end : "none"}, ${scheme}: ${problem}`);
          const there = await page.locator(".detail-scene svg").isVisible();
          if (there) shown++;
          else hidden++;
        }
        if (!pane) break;
      }
      await page.emulateMedia({ colorScheme: "light" });
    }
  }
  return { problems: [...problems], shown, hidden };
}

test("with the person's tasks and none open, from the narrowest pane to a very wide one, low to tall, divider at both ends, light and dark: the scene is whole, little, in the middle of the pane under its words, and nothing is on it", async (t) => {
  const { app, page } = await launchApp(t, { prepare: someTasks });
  await firstDrawn(page);
  // The scan sees what it is for: a button laid on the scene.
  await sizeTo(app, page, 900, 640);
  await page.evaluate(() => {
    const r = document.querySelector(".detail-scene svg")!.getBoundingClientRect();
    const b = Object.assign(document.createElement("button"), { id: "sweep-test", textContent: "On it" });
    b.style.cssText = `position:fixed;left:${r.left + 20}px;top:${r.top + 20}px`;
    document.body.append(b);
  });
  assert.ok((await scan(page, false)).some((p) => p.includes("button#sweep-test is on the scene")), "the scan sees something on the scene");
  await page.evaluate(() => document.getElementById("sweep-test")!.remove());

  const { problems, shown, hidden } = await sweep(app, page, false);
  assert.ok(shown >= 40 && hidden >= 8, `looked ${shown} times with it shown and ${hidden} with it hidden`);
  assert.deepEqual(problems.slice(0, 20), [], `${problems.length} problems`);
});

test("on the first run, the same sweep: the scene is whole, little, in the middle of the pane, and nothing is on it", async (t) => {
  const { app, page } = await launchApp(t);
  await page.waitForSelector("#view[data-first-run]");
  const { problems, shown, hidden } = await sweep(app, page, true);
  assert.ok(shown >= 40 && hidden >= 8, `looked ${shown} times with it shown and ${hidden} with it hidden`);
  assert.deepEqual(problems.slice(0, 20), [], `${problems.length} problems`);
});

/** What is wrong with the drawing itself: a part outside its box (so cut), a part with no colour, or nothing VoiceOver or Tab could reach. Gives its colours too. */
const drawingNow = (page: Page) =>
  page.evaluate(() => {
    const problems: string[] = [];
    const scene = document.querySelector<HTMLElement>(".detail-scene")!;
    const svg = scene.querySelector<SVGSVGElement>("svg")!;
    const box = svg.getBoundingClientRect();
    const scale = box.width / svg.viewBox.baseVal.width;
    const colours: string[] = [];
    const shapes = [...svg.querySelectorAll<SVGGraphicsElement>("path, rect, circle, ellipse, line, polyline, polygon")];
    if (shapes.length === 0) problems.push("no shapes");
    for (const [i, shape] of shapes.entries()) {
      const s = getComputedStyle(shape);
      const what = `${shape.tagName}${shape.getAttribute("class") ? `.${shape.getAttribute("class")}` : ""} (${i + 1})`;
      const stroke = s.stroke !== "none" ? (parseFloat(s.strokeWidth) / 2) * scale : 0;
      const r = shape.getBoundingClientRect();
      if (r.left - stroke < box.left - 0.5 || r.right + stroke > box.right + 0.5 || r.top - stroke < box.top - 0.5 || r.bottom + stroke > box.bottom + 0.5) {
        problems.push(`${what} runs out of the drawing's box, so it is cut`);
      }
      if (s.fill === "none" && s.stroke === "none") problems.push(`${what} has no colour`);
      if (s.fill === "rgb(0, 0, 0)") problems.push(`${what} is black: its stylesheet gave it no fill`);
      colours.push(`${s.fill} ${s.stroke}`);
    }
    for (const el of [scene, ...scene.querySelectorAll<HTMLElement | SVGElement>("*")]) {
      if (el.tabIndex >= 0) problems.push(`${el.tagName} can take the keys`);
    }
    if (scene.getAttribute("aria-hidden") !== "true" || svg.getAttribute("aria-hidden") !== "true" || svg.getAttribute("focusable") !== "false") problems.push("not hidden from VoiceOver");
    return { problems, colours };
  });

test("every scene in the list, on its day: whole, every part coloured, light and dark, at the smallest pane that shows it and a very wide window, and out of VoiceOver's reach and the Tab order", async (t) => {
  const { app, page } = await launchApp(t, { prepare: someTasks, env: { [NOW_ENV]: noonOn(FIRST_DAY) } });
  await firstDrawn(page);
  const bar = await page.evaluate(() => document.getElementById("top")!.getBoundingClientRect().height);
  // The smallest pane that shows a scene: the narrowest pane, a pixel more room than TOO_LOW inside its padding (12 over and under).
  const smallest = [DEFAULT_LIST + 1 + MIN_DETAIL, Math.ceil(bar) + 24 + TOO_LOW + 1] as const;
  const problems: string[] = [];
  for (const [i, id] of SCENES.entries()) {
    await clockTo(app, noonOn(addDays(FIRST_DAY, i)));
    await sceneIs(page, id);
    for (const [width, height] of [smallest, [2560, 1440]] as const) {
      await sizeTo(app, page, width, height);
      assert.ok(await page.locator(".detail-scene svg").isVisible(), `${id} shows at ${width} by ${height}`);
      const seen: Record<string, string[]> = {};
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        const where = `${id}, ${width} by ${height}, ${scheme}`;
        for (const problem of await scan(page, false)) problems.push(`${where}: ${problem}`);
        const drawing = await drawingNow(page);
        for (const problem of drawing.problems) problems.push(`${where}: ${problem}`);
        seen[scheme] = drawing.colours;
      }
      if (JSON.stringify(seen.light) === JSON.stringify(seen.dark)) problems.push(`${id}, ${width} by ${height}: the same colours in dark as in light`);
      await page.emulateMedia({ colorScheme: "light" });
    }
    // Nothing of it in the accessibility tree.
    const nodes = await axTree(page);
    for (const selector of [".detail-scene", ".detail-scene svg", ".detail-scene svg > *"]) {
      if ((await nodeFor(page, nodes, selector)) !== null) problems.push(`${id}: ${selector} is in the accessibility tree`);
    }
  }
  assert.deepEqual(problems.slice(0, 20), [], `${problems.length} problems`);
});

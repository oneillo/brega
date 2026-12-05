// Colours that tell things apart (Batch 10, F-5 and F-6: parts that blend
// into each other are hard to tell apart), in the real app, hidden, on a
// throwaway folder, light and dark. Each ratio is worked out from the colours the
// window draws (WCAG's contrast ratio; 1 is the same colour):
// - the edges of boxes, lists to pick from and buttons stand out from the
//   pane they sit on, and the line between the list and the pane from both;
// - a button has a fill of its own, told apart from a box's and the pane's;
// - in dark, the pane sits a step below the list and the boxes on it, and a
//   task waiting for the person's OK has a box that stands out from the pane;
// - the chosen row has a 2-pixel accent bar at its left edge; the row under
//   the pointer has none, so the two can't be taken for each other.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { launchApp } from "./helpers/window.ts";
import { unwatchedRun } from "./security-window-helpers.ts";
import { openTask, rowOf, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";
import { window as YOU } from "./helpers/store-setup.ts";

/** The least each pair may be apart, as set in style.css. */
const LEAST = {
  light: { edgeOnPane: 1.65, edgeOnList: 1.8, dividerOnPane: 1.65, buttonFromBox: 1.15, buttonFromPane: 1.05, boxFromPane: 1.08, listFromPane: 1.08, warmFromPane: 1.08, warmEdge: 1.3, bar: 4 },
  dark: { edgeOnPane: 2.5, edgeOnList: 2.1, dividerOnPane: 2.5, buttonFromBox: 1.15, buttonFromPane: 1.35, boxFromPane: 1.15, listFromPane: 1.15, warmFromPane: 1.1, warmEdge: 1.5, bar: 4 },
};

type Rgb = [number, number, number];

const rgb = (css: string): Rgb => {
  const m = css.match(/[\d.]+/g);
  if (!m || (m.length > 3 && Number(m[3]) < 1)) throw new Error(`${css} isn't a solid colour`);
  return [Number(m[0]), Number(m[1]), Number(m[2])];
};

const luminance = ([r, g, b]: Rgb) => {
  const lin = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};

/** WCAG's contrast ratio between two drawn colours. */
const ratio = (a: string, b: string) => {
  const [x, y] = [luminance(rgb(a)), luminance(rgb(b))].sort((p, q) => q - p);
  return Math.round(((x! + 0.05) / (y! + 0.05)) * 100) / 100;
};

/** The colours drawn now: the surfaces, a box, a list to pick from, a button, the divider, and the chosen row's bar. */
const drawn = (page: Page) =>
  page.evaluate(() => {
    const at = (s: string) => {
      const el = document.querySelector(s);
      if (!el) throw new Error(`Nothing matches ${s}.`);
      return getComputedStyle(el);
    };
    /** The colour drawn behind an element: its own, or the first one under it. */
    const behind = (s: string) => {
      for (let el = document.querySelector(s); el; el = el.parentElement) {
        const colour = getComputedStyle(el).backgroundColor;
        if (!/rgba\(.*, 0\)$/.test(colour)) return colour;
      }
      throw new Error(`Nothing is drawn behind ${s}.`);
    };
    const chosen = document.querySelector(".row[aria-selected='true']")!;
    const bar = getComputedStyle(chosen, "::before");
    return {
      pane: behind("#detail"),
      list: behind("#view"),
      box: at("#detail .edit-day").backgroundColor,
      boxEdge: at("#detail .edit-day").borderTopColor,
      pickEdge: at("#detail select.edit-agent").borderTopColor,
      button: at("#detail .edit-finish").backgroundColor,
      buttonEdge: at("#detail .edit-finish").borderTopColor,
      divider: at("#divider").backgroundColor,
      row: getComputedStyle(chosen).backgroundColor,
      bar: { shown: bar.content !== "none" && bar.display !== "none", colour: bar.backgroundColor, width: parseFloat(bar.width), left: chosen.getBoundingClientRect().left },
    };
  });

/** Whether the row has the chosen row's bar. */
const hasBar = (page: Page, id: number) =>
  page.evaluate((id) => {
    const bar = getComputedStyle(document.querySelector(`.row[data-task-id='${id}']`)!, "::before");
    return bar.content !== "none" && bar.display !== "none";
  }, id);

test("edges, buttons, the pane and the chosen row stand apart, light and dark", async (t) => {
  let ids = { open: 0, other: 0, waiting: 0 };
  const { page } = await launchApp(t, {
    prepare: (store) => {
      ids.open = store.addTask(YOU, { title: "Call the bank", due: TODAY }).id;
      ids.other = store.addTask(YOU, { title: "Order more coffee beans", due: TODAY }).id;
      ids.waiting = store.addTask(unwatchedRun(store).run, { title: "Renew both passports" }).id;
    },
  });
  await firstDrawn(page);
  await openTask(page, ids.open);
  // The pointer on another row.
  await rowOf(page, ids.other).hover();

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const c = await drawn(page);
    const least = LEAST[scheme];
    const seen = {
      edgeOnPane: Math.min(ratio(c.boxEdge, c.pane), ratio(c.pickEdge, c.pane), ratio(c.buttonEdge, c.pane)),
      edgeOnList: ratio(c.divider, c.list),
      dividerOnPane: ratio(c.divider, c.pane),
      buttonFromBox: ratio(c.button, c.box),
      buttonFromPane: ratio(c.button, c.pane),
      boxFromPane: ratio(c.box, c.pane),
      listFromPane: ratio(c.list, c.pane),
      bar: ratio(c.bar.colour, c.row),
    };
    for (const [pair, value] of Object.entries(seen)) {
      assert.ok(value >= least[pair as keyof typeof least], `${scheme}: ${pair} is ${value}:1, at least ${least[pair as keyof typeof least]}:1 wanted (${JSON.stringify(c)})`);
    }
    assert.equal(c.bar.shown, true, `${scheme}: the chosen row has its bar`);
    assert.equal(c.bar.width, 2, `${scheme}: the bar is 2 pixels`);
    assert.equal(await hasBar(page, ids.other), false, `${scheme}: the row under the pointer has none`);
  }

  // A task waiting for the person's OK: its box stands out from the pane, light and dark.
  await page.click(".tab[data-tab='review']");
  await waitForScreen(page, (s) => s.tab === "review", "Review");
  await openTask(page, ids.waiting);
  await page.waitForSelector("#detail .facts-waiting");
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const warm = await page.evaluate(() => {
      const box = getComputedStyle(document.querySelector("#detail .facts-waiting")!);
      return { fill: box.backgroundColor, edge: box.borderTopColor, pane: getComputedStyle(document.getElementById("detail")!).backgroundColor };
    });
    const least = LEAST[scheme];
    assert.ok(ratio(warm.fill, warm.pane) >= least.warmFromPane, `${scheme}: the waiting box is ${ratio(warm.fill, warm.pane)}:1 from the pane`);
    assert.ok(ratio(warm.edge, warm.pane) >= least.warmEdge, `${scheme}: its edge is ${ratio(warm.edge, warm.pane)}:1 from the pane`);
  }
});

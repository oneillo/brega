// One scale each for type, line heights, spacing and corners (Batch 10,
// F-28), held so no later change drifts. The scales are named at the top of
// src/renderer/shell/style.css. Two checks:
// - the stylesheets: every size, weight, line height, gap, padding, margin
//   and corner written for the main window (src/renderer/*/*.css, but Help's
//   page, which has its own reading look) is on its scale, so states the
//   window check doesn't reach (a session that stopped, a drag) are held too;
// - the window: the real app, hidden, on a throwaway folder with the test
//   agents, in its main states (a task with links and a trail, one an agent
//   works on, Review with a task waiting for the person's OK and two finished, Done
//   with a dropped one, quick add's hint, a notice), light and dark: every
//   element drawn uses only those values, size and weight in pairs.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ElectronApplication, Page } from "playwright-core";
import { addDays, type Store } from "../src/store/index.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { launchApp, ROOT } from "./helpers/window.ts";
import { unwatchedRun } from "./security-window-helpers.ts";
import { openTask, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";

/** Size and weight, in pairs: 11 semibold for pills and counts; 12 regular, medium and semibold; 13 regular and semibold; 15 semibold for the open task's title. */
const TYPE = ["11 600", "12 400", "12 500", "12 600", "13 400", "13 600", "15 600"];
const SIZES = [11, 12, 13, 15];
const WEIGHTS = [400, 500, 600];
/** 16 for a line, 20 where the task's own words wrap and for its title. */
const LINES = [16, 20];
const SPACE = [0, 4, 8, 12, 16, 24, 48];
/** And round, for dots. */
const CORNERS = [0, 4, 6, 8];

/**
 * Values off the scales, each kept for a reason:
 * - 2, inside a pill (Dropped, Working now, an agent's name) and the switch (Mine, Agents, All);
 * - 2, above and below a link in the notes, so its words fill their line and a link on two lines leaves no gap between them;
 * - 14, the pane's top, so its first row is level with the switch beside it;
 * - -1, under the tab in front, which covers the tab bar's line to join the list;
 * - 1, under the tab in front's name, the pixel of that line it covers, so its name stays level with the other tabs' (Batch 18);
 * - -9, each side of the open task's title, its padding and edge drawn out past the column, so its words start on the column's edge whether its box shows or not (2026-11-22: plain words until clicked);
 * - -8, over the facts' line under the title, so it sits close under the title's words as its subtitle (2026-11-22).
 */
const KEPT: { css: string; rule: RegExp; what: RegExp; value: number }[] = [
  { css: ".row-tag, .row-who", rule: /^\.row-(tag|who)\b/, what: /^(padding|row-gap|column-gap)/, value: 2 },
  { css: ".whose-switch", rule: /^\.whose-switch$/, what: /^(padding|row-gap|column-gap)/, value: 2 },
  { css: ".note-link", rule: /^\.note-link$/, what: /^padding-(top|bottom)$/, value: 2 },
  { css: "#detail", rule: /^#detail$/, what: /^padding-top$/, value: 14 },
  { css: '.tab[aria-selected="true"]', rule: /^\.tab\[aria-selected="true"\]/, what: /^margin-bottom$/, value: -1 },
  { css: '.tab[aria-selected="true"]', rule: /^\.tab\[aria-selected="true"\]/, what: /^padding-bottom$/, value: 1 },
  { css: "#detail-fields .edit-title", rule: /^#detail-fields \.edit-title$/, what: /^margin-(left|right|inline)$/, value: -9 },
  { css: "#detail-fields #detail-facts", rule: /^#detail-fields #detail-facts$/, what: /^margin-top$/, value: -8 },
];

// The stylesheets ----------------------------------------------------------------------

/** The main window's stylesheets: every part's, but Help's page. */
function sheets(): { file: string; text: string }[] {
  const renderer = join(ROOT, "src", "renderer");
  return readdirSync(renderer, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== "help")
    .flatMap((d) =>
      readdirSync(join(renderer, d.name))
        .filter((f) => f.endsWith(".css"))
        .map((f) => ({ file: `${d.name}/${f}`, text: readFileSync(join(renderer, d.name, f), "utf8") })),
    );
}

/** Every declaration, with the selector of its rule. */
function declarations(text: string): { selector: string; prop: string; value: string }[] {
  const out: { selector: string; prop: string; value: string }[] = [];
  const bare = text.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const rule of bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = rule[1]!.trim();
    for (const part of rule[2]!.split(";")) {
      const at = part.indexOf(":");
      if (at < 0) continue;
      const prop = part.slice(0, at).trim();
      if (prop.startsWith("--")) continue;
      out.push({ selector, prop, value: part.slice(at + 1).replace(/!important/, "").trim() });
    }
  }
  return out;
}

const pxOf = (token: string): number | null => {
  if (token === "0") return 0;
  const m = /^(-?\d+(?:\.\d+)?)px$/.exec(token);
  return m ? Number(m[1]) : null;
};

const kept = (selector: string, prop: string, value: number) =>
  KEPT.some((k) => k.what.test(prop) && k.value === value && selector.split(",").some((part) => k.rule.test(part.trim())));

/** A shorthand's values, side by side: padding 4px 8px is 4 at the top and bottom, 8 at the right and left. */
function sidesOf(prop: string, tokens: string[]): [string, string][] {
  if (prop === "gap") return [["row-gap", tokens[0]!], ["column-gap", tokens[1] ?? tokens[0]!]];
  if (prop !== "padding" && prop !== "margin") return [[prop, tokens[0]!]];
  const [t, r = t, b = t, l = r] = tokens;
  return [[`${prop}-top`, t!], [`${prop}-right`, r!], [`${prop}-bottom`, b!], [`${prop}-left`, l!]];
}

/** What is off the scales in one declaration, if anything. */
function offScale(selector: string, prop: string, value: string): string | null {
  const tokens = value.split(/\s+/);
  if (/^(padding|margin)(-(top|right|bottom|left))?$|^(row-|column-)?gap$/.test(prop)) {
    for (const [side, token] of sidesOf(prop, tokens)) {
      if (token === "auto") continue;
      const n = pxOf(token);
      if (n === null) return token;
      if (kept(selector, side, n)) continue;
      if (n < 0 || !SPACE.includes(n)) return `${side} ${token}`;
    }
    return null;
  }
  if (/^border(-(top|bottom)-(left|right))?-radius$/.test(prop)) {
    for (const token of tokens) {
      const n = pxOf(token);
      if (token !== "50%" && (n === null || !CORNERS.includes(n))) return token;
    }
    return null;
  }
  if (prop === "font-size") return SIZES.includes(pxOf(value) ?? -1) ? null : value;
  if (prop === "font-weight") return WEIGHTS.includes(Number(value)) ? null : value;
  if (prop === "line-height") return LINES.includes(pxOf(value) ?? -1) ? null : value;
  if (prop === "font") {
    // [weight] size/line family: the shorthand sets the line height too, so it must say one.
    const m = /^(?:(\d+)\s+)?(\d+px)(?:\/(\S+))?\s/.exec(value);
    if (!m) return value;
    if (m[1] && !WEIGHTS.includes(Number(m[1]))) return m[1];
    if (!SIZES.includes(pxOf(m[2]!) ?? -1)) return m[2]!;
    if (!m[3] || !LINES.includes(pxOf(m[3]) ?? -1)) return `${m[2]}/${m[3] ?? "normal"}`;
    return null;
  }
  return null;
}

test("every size, weight, line height, gap, padding, margin and corner in the main window's styles is on its scale", () => {
  const off: string[] = [];
  for (const { file, text } of sheets()) {
    for (const { selector, prop, value } of declarations(text)) {
      const bad = offScale(selector, prop, value);
      if (bad !== null) off.push(`${file}: ${selector} { ${prop}: ${value} } (${bad})`);
    }
  }
  assert.deepEqual(off, [], `off the scales:\n${off.join("\n")}`);
});

// The window -------------------------------------------------------------------------------

/** What is off the scales among the elements drawn now, and how many showed words. Runs in the page. */
function scan(page: Page, where: string): Promise<{ off: string[]; words: number }> {
  return page.evaluate(
    ({ where, type, lines, space, corners, keptList }) => {
      const out: string[] = [];
      let seen = 0;
      const name = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${[...el.classList].map((c) => `.${c}`).join("")}`;
      const isKept = (el: Element, prop: string, value: number) => keptList.some((k) => el.matches(k.css) && new RegExp(k.what).test(prop) && k.value === value);
      const sides = ["top", "right", "bottom", "left"];
      for (const el of document.body.querySelectorAll("*")) {
        if (!(el instanceof HTMLElement) || ["SCRIPT", "STYLE", "OPTION", "OPTGROUP", "BR"].includes(el.tagName)) continue;
        if (el.getClientRects().length === 0) continue;
        const s = getComputedStyle(el);
        if (s.visibility === "hidden") continue;
        const map = el.computedStyleMap();
        const box = el.getBoundingClientRect();

        // Type, where it draws words.
        const control = ["TEXTAREA", "SELECT", "BUTTON"].includes(el.tagName) || (el instanceof HTMLInputElement && !["checkbox", "radio"].includes(el.type));
        const words = control || [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "");
        if (words) {
          seen++;
          const pair = `${parseFloat(s.fontSize)} ${s.fontWeight}`;
          if (!type.includes(pair)) out.push(`${name(el)}: type ${pair}`);
          const line = parseFloat(s.lineHeight);
          if (!lines.includes(line)) out.push(`${name(el)}: line height ${s.lineHeight}`);
        }

        // Spacing: as set (computedStyleMap keeps "auto"), not as laid out.
        const props = [...sides.map((d) => `padding-${d}`), ...sides.map((d) => `margin-${d}`), "row-gap", "column-gap"];
        for (const prop of props) {
          const v = map.get(prop);
          if (v instanceof CSSKeywordValue) continue; // auto, normal
          if (!(v instanceof CSSUnitValue) || v.unit !== "px") {
            out.push(`${name(el)}: ${prop} ${String(v)}`);
            continue;
          }
          const n = Math.round(v.value * 100) / 100;
          if (isKept(el, prop, n)) continue;
          if (n < 0 || !space.includes(n)) out.push(`${name(el)}: ${prop} ${n}`);
        }

        // Corners, or round.
        for (const corner of ["TopLeft", "TopRight", "BottomRight", "BottomLeft"] as const) {
          const value = s[`border${corner}Radius`];
          if (value === "50%") continue;
          const n = parseFloat(value);
          if (!/^[\d.]+px$/.test(value)) out.push(`${name(el)}: corner ${value}`);
          else if (!corners.includes(n) && n < Math.min(box.width, box.height) / 2 - 0.5) out.push(`${name(el)}: corner ${value}`);
        }
      }
      return { off: [...new Set(out)].map((line) => `${where}: ${line}`), words: seen };
    },
    { where, type: TYPE, lines: LINES, space: SPACE, corners: CORNERS, keptList: KEPT.map((k) => ({ css: k.css, what: k.what.source, value: k.value })) },
  );
}

/** Off the scales now, light and dark. */
async function both(page: Page, where: string): Promise<string[]> {
  const off: string[] = [];
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const { off: here, words } = await scan(page, `${where}, ${scheme}`);
    // Not a pass by seeing nothing: each state draws dozens of words.
    assert.ok(words >= 40, `${where}, ${scheme}: only ${words} elements with words were drawn`);
    off.push(...here);
  }
  await page.emulateMedia({ colorScheme: "light" });
  return off;
}

async function size(app: ElectronApplication, page: Page, width: number, height: number) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction((w) => document.body.clientWidth === w, width);
}

interface Ids {
  links: number;
  running: number;
  waiting: number;
  finished: number;
  dropped: number;
}

/** A list with something in every look the window has: late days, a full group, agents' names, a run, links, a waiting task, finished and dropped ones. */
function fill(store: Store): Ids {
  const add = (title: string, due: string | null, notes = "") => store.addTask(YOU, { title, due, notes }).id;
  add("Renew the car registration", addDays(TODAY, -2));
  for (let i = 1; i <= 8; i++) add(`Something for today ${i}`, TODAY);
  const links = add("Comment on the new lease spec", TODAY, "Read it before Friday.\n\nhttps://example.com/lease/overview\n\nLast round's notes are at https://example.com/lease/history.");
  const handed = add("Plan next week's training block", addDays(TODAY, 1));
  const nine = new Date(Date.now() + 86_400_000);
  nine.setHours(9, 0, 0, 0);
  store.handOff(YOU, handed, "trainer", nine);
  const running = add("Draft the blog intro", TODAY, "Two paragraphs.");
  const { session } = store.startSession(YOU, running, "writer");
  store.setSessionPlace(YOU, session.id, "pane-1");
  const waiting = store.addTask(unwatchedRun(store).run, { title: "Renew both passports", due: addDays(TODAY, 3), notes: "Both expire in March." }).id;
  let finished = 0;
  for (const title of ["Summarise the reading notes", "Tidy the drafts folder"]) {
    finished = store.addTask(OWN, { title, due: TODAY }).id;
    store.finishTask(OWN, finished, "Wrote the summary into the weekly update draft.");
  }
  store.finishTask(YOU, add("Pay the electricity bill", addDays(TODAY, -1)), "Paid online.");
  const dropped = add("Return the library books", addDays(TODAY, -3));
  store.dropTask(YOU, dropped);
  return { links, running, waiting, finished, dropped };
}

async function tab(page: Page, key: "tasks" | "review" | "done") {
  await page.click(`.tab[data-tab='${key}']`);
  await waitForScreen(page, (s) => s.tab === key, key);
}

test("every element the window draws, in its main states, light and dark, uses only the scales", async (t) => {
  let ids: Ids | undefined;
  const { app, page } = await launchApp(t, {
    // The quick-add keys taken at first open: a notice that stays.
    env: { TASKS_AGENTS_DIR: TEST_AGENTS, TASKS_TEST_KEYS_TAKEN: "1" },
    prepare: (store) => void (ids = fill(store)),
  });
  await firstDrawn(page);
  await size(app, page, 900, 640);
  const off: string[] = [];

  await page.click(".whose-option[data-whose='all']");
  await page.waitForSelector(".row-rex");
  await openTask(page, ids!.links);
  await page.waitForSelector("#detail .open-link");
  await page.waitForSelector("#notice:not(:empty)");
  off.push(...(await both(page, "a task with links, in All")));

  await openTask(page, ids!.running);
  await page.waitForSelector("#detail .start-running");
  off.push(...(await both(page, "a task an agent works on")));

  await page.fill(".quick-add-input", "Call the plumber fri");
  await page.waitForSelector(".quick-add-hint:not([hidden])");
  off.push(...(await both(page, "quick add's hint")));
  await page.fill(".quick-add-input", "");

  await tab(page, "review");
  await openTask(page, ids!.waiting);
  await page.waitForSelector("#detail .facts-waiting");
  off.push(...(await both(page, "Review, a task waiting for the person's OK")));

  await openTask(page, ids!.finished);
  await page.waitForSelector("#detail .trail-said");
  off.push(...(await both(page, "Review, a task an agent finished")));

  await tab(page, "done");
  await openTask(page, ids!.dropped);
  off.push(...(await both(page, "Done, a dropped task")));

  assert.deepEqual(off, [], `off the scales:\n${off.join("\n")}`);
});

/** Where the words of each element `selector` finds start and end: the box of its text, not of the element. */
const wordsOf = (page: Page, selector: string) =>
  page.evaluate((s) => {
    return [...document.querySelectorAll(s)]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const r = range.getBoundingClientRect();
        return { left: r.left, right: r.right };
      });
  }, selector);

const edges = async (page: Page, selector: string) => {
  const box = (await page.locator(selector).first().boundingBox())!;
  return { left: box.x, right: box.x + box.width };
};

test("group headings start their words where the titles start, and Tomorrow and Next week end where the lists under them end", async (t) => {
  let id = 0;
  const { app, page } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (store) => {
      store.addTask(YOU, { title: "Renew the car registration", due: addDays(TODAY, -2) });
      id = store.addTask(YOU, { title: "Call the bank", due: TODAY }).id;
      store.addTask(YOU, { title: "Plan the trip", due: addDays(TODAY, 1) });
    },
  });
  await firstDrawn(page);
  for (const width of [900, 1600]) {
    await size(app, page, width, 640);
    await openTask(page, id);
    const titles = await wordsOf(page, "#view .row-title");
    for (const heading of await wordsOf(page, "#view .group-title")) {
      assert.ok(Math.abs(heading.left - titles[0]!.left) <= 0.5, `${width}: a heading starts at ${heading.left}, the titles at ${titles[0]!.left}`);
    }
    // Defer until's buttons share the next column's cell: they start and end where Suggested agent's list does.
    const [tomorrow, nextWeek, list] = [await edges(page, "#detail .edit-defer-to"), await edges(page, "#detail .edit-defer-to >> nth=1"), await edges(page, "#detail .edit-field-suggested select")];
    assert.ok(Math.abs(tomorrow.left - list.left) <= 0.5, `${width}: Tomorrow starts at ${tomorrow.left}, the list under it at ${list.left}`);
    assert.ok(Math.abs(nextWeek.right - list.right) <= 0.5, `${width}: Next week ends at ${nextWeek.right}, the list under it at ${list.right}`);
  }
});

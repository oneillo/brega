// Tab walks the whole window and you always see where the keys are (Batch 11,
// G-3, G-5, G-9 and G-15; WCAG 2.2, 2.1.1, 2.4.3 and 2.4.7), in the real app,
// hidden, on a throwaway folder with the test agents, light and dark.
//
// In each main state (the list with no task open, an open task, Review with a
// task waiting for the person's OK, Review with a reminder waiting for it
// opened (Batch 34), Done with a dropped task open, Help, and
// Settings), Tab from
// the top:
// - stops on every control that can take the keys, and on nothing else (a
//   list of rows, or of tabs, that takes one stop and arrows counts once:
//   whatever has tabindex 0 is a stop; a row's tick box is never one);
// - goes in the order of the screen: the top bar, the list, the pane; inside
//   each, top to bottom, and left to right along a line (down a column, then
//   the next, where the words are set in columns). The one control allowed
//   out of that order is the divider, which may come after the pane (review
//   of Batch 13): a split view's divider on the Mac is not a stop in the way
//   between its two panes, so Tab goes from the list to the details in one
//   press. It is still reached, with its ring, like every other control;
// - comes back round to where it started;
// - and every stop shows where the keys are: the window's pixels around the
//   control, with the keys on it and with the keys nowhere, differ by 3:1 or
//   more over a mark at least 2 pixels thick (a ring, the divider's grip),
//   not only a faint change or a hair-thin line. Each kind of control is
//   pictured on each surface it sits on (a tick box on the list and on the
//   open row), once in each mode. The caret is hidden while measuring, so it
//   doesn't count.
// And where the keys wait with no control under them (the list, after the
// open task leaves it, and the row of actions, after its button goes;
// Batch 10's F-4), a ring all round shows it, and nothing inside changes, so
// it can't be taken for the open row.
//
// The list's groups are one Tab stop since Batch 13 (item 1): what is inside
// them is reached with the arrows, Left and Tab from where the keys are. So
// in each state the keys also walk the list from top to bottom with Down,
// and on each stop Tab goes through its own buttons and Shift-Tab back, and
// from a group's first task Left goes to the group's name (and Tab on to its
// "Show fewer"), and Down back. Every control in the groups but the tick
// boxes (Space on the row presses them: tests/list-one-stop.test.ts) is
// reached so, in the order of the screen, each with a ring as above.
import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import type { Page } from "playwright-core";
import { addDays, type Store } from "../src/store/index.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { unwatchedRun } from "./security-window-helpers.ts";
import { openTask, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";
import { launchWithReminders, waitingReminder } from "./helpers/waiting-reminders.ts";
import { ask, asking } from "./helpers/decisions.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";

/** How many pixels of a mark at least 2 thick (each the corner of a 2-by-2 square that changed by 3:1) a stop must show: half a tick box's ring. */
const LEAST_MARK = 40;
/** How far around a control its mark is looked for: a ring 2 pixels wide, 2 out. */
const AROUND = 6;

// The window's pixels ------------------------------------------------------------------

interface Shot {
  width: number;
  height: number;
  /** Each pixel's relative luminance (WCAG). */
  lum: Float32Array;
}

const LIN = Float32Array.from({ length: 256 }, (_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));

/** A screenshot, read: Chromium's PNGs are 8 bits a channel, RGB or RGBA, not interlaced. */
function read(png: Buffer): Shot {
  let at = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const data: Buffer[] = [];
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    const kind = png.toString("ascii", at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (kind === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      channels = { 2: 3, 6: 4 }[body[9]!] ?? 0;
      if (body[8] !== 8 || channels === 0 || body[12] !== 0) throw new Error("A screenshot in a form this reader doesn't know.");
    } else if (kind === "IDAT") data.push(body);
    else if (kind === "IEND") break;
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const lum = new Float32Array(width * height);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = new Uint8Array(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels]! : 0;
      const b = prev[x]!;
      const c = x >= channels ? prev[x - channels]! : 0;
      let v = line[x]!;
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 255;
    }
    for (let x = 0; x < width; x++) {
      const i = x * channels;
      lum[y * width + x] = 0.2126 * LIN[cur[i]!]! + 0.7152 * LIN[cur[i + 1]!]! + 0.0722 * LIN[cur[i + 2]!]!;
    }
    prev = cur;
  }
  return { width, height, lum };
}

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Mark {
  /** Pixels of a mark at least 2 thick that changed by 3:1 or more. */
  thick: number;
  /** Which sides of the box such a change reaches (within AROUND of each). */
  sides: { top: boolean; right: boolean; bottom: boolean; left: boolean };
  /** Pixels inside the box, AROUND in from its edges, that changed at all. */
  inside: number;
}

/** What changed around `box` between the window with the keys elsewhere (`before`) and on it (`after`). */
function markAround(before: Shot, after: Shot, box: Box): Mark {
  const x0 = Math.max(0, Math.floor(box.x) - AROUND);
  const y0 = Math.max(0, Math.floor(box.y) - AROUND);
  const x1 = Math.min(after.width, Math.ceil(box.x + box.width) + AROUND);
  const y1 = Math.min(after.height, Math.ceil(box.y + box.height) + AROUND);
  const w = x1 - x0;
  const strong = new Uint8Array(Math.max(0, w * (y1 - y0)));
  let inside = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const [a, b] = [before.lum[y * after.width + x]!, after.lum[y * after.width + x]!];
      if (contrast(a, b) >= 3) strong[(y - y0) * w + (x - x0)] = 1;
      const deep = x >= box.x + AROUND && x < box.x + box.width - AROUND && y >= box.y + AROUND && y < box.y + box.height - AROUND;
      if (deep && a !== b) inside++;
    }
  }
  const sides = { top: false, right: false, bottom: false, left: false };
  let thick = 0;
  for (let y = 0; y + 1 < y1 - y0; y++) {
    for (let x = 0; x + 1 < w; x++) {
      const i = y * w + x;
      if (!(strong[i] && strong[i + 1] && strong[i + w] && strong[i + w + 1])) continue;
      thick++;
      const [px, py] = [x + x0, y + y0];
      if (Math.abs(py - box.y) <= AROUND) sides.top = true;
      if (Math.abs(py - (box.y + box.height)) <= AROUND) sides.bottom = true;
      if (Math.abs(px - box.x) <= AROUND) sides.left = true;
      if (Math.abs(px - (box.x + box.width)) <= AROUND) sides.right = true;
    }
  }
  return { thick, sides, inside };
}

// Where the keys are ---------------------------------------------------------------------

/** The parts of the window a stop can be in (Stop.part) that outOfOrder names. */
const DIVIDER = 2;
const PANE = 3;

interface Stop {
  /** Its name among the controls that can take the keys, or null if it isn't one. */
  key: string | null;
  name: string;
  /** Top bar 0, list 1, divider 2 (DIVIDER), pane 3 (PANE), anything else 4. */
  part: number;
  /** On screen now. */
  box: Box;
  /** In its scrolled content, for the order. */
  at: { top: number; bottom: number; left: number; right: number };
  /** Set in columns: the box of the nearest part with columns, if any. */
  columns: boolean;
  visible: boolean;
  /** Every scroll position now, so a picture taken earlier can be told apart. */
  scrolls: string;
  /** Its kind and the surface it sits on: its tag and classes, and the colour behind it. */
  kind: string;
  /** In the list's groups: which group, and which task's row it is or is on ("" for none). */
  group: string | null;
  task: string;
}

/**
 * A name for each control that can take the keys now, the same however often
 * the window draws it again: its task, kind, words and focus key, and which
 * of its kind it is. Kept in the page (as `keyed`) for the other steps. Each
 * is a Tab stop (`tab`), or in the list's groups (`inList`), where the
 * arrows, Left and Tab from the keys' place reach it; a tick box is neither.
 */
const KEYED = `
  window.keyed = () => {
    const list = [...document.querySelectorAll("*")].filter((el) => {
      const inList = el.matches("#view .group :is(.row[data-task-id], .row[data-reminder-id], .row[data-decision-id], button, input):not(.row-done)");
      if ((el.tabIndex < 0 && !inList) || el.disabled || el.getClientRects().length === 0) return false;
      return getComputedStyle(el).visibility !== "hidden" && !el.closest("[inert]");
    });
    const times = new Map();
    return list.map((el) => {
      // A waiting reminder's row (Batch 34) and a decision's (Batch 36) are their own, as a task's is.
      const row = el.closest("#view [data-task-id], #view [data-reminder-id], #view [data-decision-id]");
      const task = row ? (row.dataset.taskId ?? (row.dataset.reminderId !== undefined ? "reminder " + row.dataset.reminderId : "decision " + row.dataset.decisionId)) : "";
      const words = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\\s+/g, " ").slice(0, 30);
      const base = task + " " + el.tagName.toLowerCase() + "." + [...el.classList].join(".") + " " + words + (el.dataset.focusKey ? " " + el.dataset.focusKey : "");
      const n = (times.get(base) ?? 0) + 1;
      times.set(base, n);
      return { el, key: n > 1 ? base + " (" + n + ")" : base, tab: el.tabIndex >= 0, inList: el.matches("#view .group *, #view .group") };
    });
  };
`;

/** The controls Tab can stop on now, by name, in the page's order. */
const controls = async (page: Page): Promise<string[]> => {
  await page.evaluate(KEYED);
  return page.evaluate(() => (window as unknown as Keyed).keyed().filter((c) => c.tab).map((c) => c.key));
};

/** Every control in the list's groups, Tab stop or not, by name, in the page's order. */
const listControls = async (page: Page): Promise<string[]> => {
  await page.evaluate(KEYED);
  return page.evaluate(() => (window as unknown as Keyed).keyed().filter((c) => c.inList).map((c) => c.key));
};

interface Keyed {
  keyed: () => { el: HTMLElement; key: string; tab: boolean; inList: boolean }[];
}

/** Where the keys are now, or null when they are on nothing. */
const stopNow = (page: Page): Promise<Stop | null> =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body || el === document.documentElement) return null;
    const r = el.getBoundingClientRect();
    let [dx, dy] = [0, 0];
    const scrolls: number[] = [];
    for (let n = el.parentElement; n; n = n.parentElement) {
      dx += n.scrollLeft;
      dy += n.scrollTop;
    }
    for (const n of document.querySelectorAll("*")) if (n.scrollTop || n.scrollLeft) scrolls.push(n.scrollTop, n.scrollLeft);
    let columns = false;
    for (let n = el.parentElement; n; n = n.parentElement) if (getComputedStyle(n).columnCount !== "auto") columns = true;
    let behind = "";
    for (let n: Element | null = el; n && behind === ""; n = n.parentElement) {
      const colour = getComputedStyle(n).backgroundColor;
      if (!/rgba\(.*, 0\)$/.test(colour)) behind = colour;
    }
    const part = el.closest("#top") ? 0 : el.closest("#view") ? 1 : el.id === "divider" ? 2 : el.closest("#detail, #detail-none") ? 3 : document.getElementById("top") ? 4 : 0;
    return {
      key: (window as unknown as Keyed).keyed().find((c) => c.el === el)?.key ?? null,
      name: `${el.tagName.toLowerCase()}.${[...el.classList].join(".")} ${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30)}`,
      part,
      box: { x: r.x, y: r.y, width: r.width, height: r.height },
      at: { top: r.top + dy, bottom: r.bottom + dy, left: r.left + dx, right: r.right + dx },
      columns,
      visible: el.matches(":focus-visible"),
      scrolls: scrolls.join(","),
      kind: `${el.tagName}.${[...el.classList].join(".")} on ${behind}`,
      group: el.closest<HTMLElement>("#view .group")?.dataset.group ?? null,
      task: ((row) => (row ? (row.dataset.taskId ?? (row.dataset.reminderId !== undefined ? `reminder ${row.dataset.reminderId}` : `decision ${row.dataset.decisionId}`)) : ""))(
        el.closest<HTMLElement>("#view .row:is([data-task-id], [data-reminder-id], [data-decision-id])"),
      ),
    };
  });

/** The window with the keys on nothing, then the keys back on the control named `key` (or the element `selector` finds). */
async function keysNowhere(page: Page, back: { key?: string | null; selector?: string } = {}): Promise<{ shot: Shot; scrolls: string }> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const shot = read(await page.screenshot());
  const scrolls = await page.evaluate(() => {
    const out: number[] = [];
    for (const n of document.querySelectorAll("*")) if (n.scrollTop || n.scrollLeft) out.push(n.scrollTop, n.scrollLeft);
    return out.join(",");
  });
  await page.evaluate(({ key, selector }) => {
    const el = selector ? document.querySelector<HTMLElement>(selector) : (window as unknown as Keyed).keyed().find((c) => c.key === key)?.el;
    el?.focus({ preventScroll: true });
  }, back);
  return { shot, scrolls };
}

/**
 * What a stop shows when the keys reach it: that it has them
 * (:focus-visible), that the window doesn't move when they leave it, and,
 * for each kind of control on each surface once a mode, a mark around it
 * (a picture takes 40 ms, and the seven rows of a list, or Search in every
 * state, show the keys alike). The picture with the keys nowhere is taken
 * again when the window has scrolled since.
 */
function looker(page: Page, where: string, pictured: Set<string>) {
  const wrong: string[] = [];
  let nowhere: { shot: Shot; scrolls: string } | null = null;
  return {
    wrong,
    /** The window with the keys on nothing, as it is now. */
    async fromNowhere(): Promise<void> {
      nowhere = await keysNowhere(page);
    },
    async look(stop: Stop): Promise<void> {
      if (stop.key === null) wrong.push(`${where}: the keys stop on ${stop.name}, which isn't a control`);
      if (!stop.visible) wrong.push(`${where}: ${stop.name} has the keys but doesn't say so (:focus-visible)`);
      if (nowhere === null || stop.scrolls !== nowhere.scrolls) {
        const had = nowhere !== null;
        nowhere = await keysNowhere(page, { key: stop.key });
        if (had && nowhere.scrolls !== stop.scrolls) wrong.push(`${where}: the window moved when the keys left ${stop.name}`);
      }
      if (pictured.has(stop.kind)) return;
      pictured.add(stop.kind);
      const mark = markAround(nowhere.shot, read(await page.screenshot()), stop.box);
      if (mark.thick < LEAST_MARK) wrong.push(`${where}: ${stop.name} shows the keys with ${mark.thick} pixels of a mark at 3:1 and 2 thick, ${LEAST_MARK} wanted`);
    },
  };
}

/** Whether `b` comes after `a` in the order of the screen: top to bottom, and left to right along a line (down a column, then the next). */
function outOfOrder(a: Stop, b: Stop): string | null {
  // The divider alone may come after the pane: on the Mac a split view's
  // divider isn't a stop between its two panes (review of Batch 13). Only from
  // the pane, so it can't come anywhere else out of order.
  if (b.part === DIVIDER && a.part === PANE) return null;
  if (b.part < a.part) return "back to an earlier part of the window";
  if (b.part !== a.part) return null;
  const sameLine = Math.min(a.at.bottom, b.at.bottom) - Math.max(a.at.top, b.at.top) > 0;
  if (sameLine && b.at.left < a.at.left - 1) return "to its left";
  if (!sameLine && b.at.top < a.at.top && !(a.columns && b.columns && b.at.left >= a.at.right - 1)) return "above it";
  return null;
}

/** Walk the window with Tab from the top: what is wrong, as lines that say where. */
async function walk(page: Page, where: string, pictured: Set<string>): Promise<string[]> {
  const look = looker(page, where, pictured);
  const wrong = look.wrong;
  // From the top: a click on the window's top edge, which holds no control, leaves the keys on nothing
  // and Tab starts there. The pointer stays there, off every row and button, and the caret is hidden,
  // so only the keys change the pixels.
  await page.mouse.click(2, 2);
  await page.evaluate(() => (document.documentElement.style.caretColor = "transparent"));
  const all = await controls(page);
  await look.fromNowhere();
  const stops: Stop[] = [];
  let round = false;
  for (let i = 0; i <= all.length + 4 && !round; i++) {
    await page.keyboard.press("Tab");
    const stop = await stopNow(page);
    if (stop === null) {
      wrong.push(`${where}: Tab ${i + 1} put the keys on nothing`);
      continue;
    }
    if (stops.length > 0 && stop.key === stops[0]!.key) {
      round = true;
      break;
    }
    if (stop.key !== null && !all.includes(stop.key)) wrong.push(`${where}: Tab stops on ${stop.name}, which isn't a Tab stop`);
    await look.look(stop);
    stops.push(stop);
  }
  if (!round) wrong.push(`${where}: Tab didn't come back round to ${stops[0]?.name ?? "where it started"}`);

  // Every control, once.
  const seen = new Set(stops.map((s) => s.key));
  for (const key of all) if (!seen.has(key)) wrong.push(`${where}: Tab never reaches ${key}`);

  // In the order of the screen.
  for (let i = 1; i < stops.length; i++) {
    const [a, b] = [stops[i - 1]!, stops[i]!];
    const out = outOfOrder(a, b);
    if (out) wrong.push(`${where}: from ${a.name} Tab goes to ${b.name}, ${out}`);
  }
  return wrong;
}

/** The task open in the pane, or null. */
/** What is open in the pane: a task's number, a waiting reminder's as "reminder <n>" (Batch 34), a decision's as "decision <n>" (Batch 36). Null: nothing. */
const openNow = (page: Page) =>
  page.evaluate(() => {
    if (document.getElementById("detail")!.hidden) return null;
    const reminder = document.querySelector<HTMLElement>("#view .row[data-reminder-id][aria-current='true']")?.dataset.reminderId;
    if (reminder !== undefined && document.querySelector("#detail-reminder .reminder-open")) return `reminder ${reminder}`;
    const decision = document.querySelector<HTMLElement>("#detail-decision .decision-open")?.dataset.decisionId;
    if (decision !== undefined) return `decision ${decision}`;
    return Number(document.querySelector<HTMLElement>("#detail-fields .edit")?.dataset.taskId ?? -1);
  });

/**
 * The list's groups, one Tab stop since Batch 13 (item 1): Tab from the top
 * reaches them once; then, with no task open so the arrows open nothing on
 * their way, Up to the top and Down to the end. On each stop, Tab goes on
 * through its own buttons (a row's, never another row's) and leaves the
 * list, and Shift-Tab comes back to it. From a group's first task, Left
 * goes to the group's name, Tab on through its buttons and back, and Down
 * back to the task. Every control in the groups but the tick boxes is
 * reached, in the order of the screen, each showing the keys as the Tab
 * walk's stops do. The task open before is opened again after.
 */
async function walkList(page: Page, where: string, pictured: Set<string>): Promise<string[]> {
  if ((await page.locator("#view .group").count()) === 0) return [];
  const look = looker(page, `${where}, in the list`, pictured);
  const wrong = look.wrong;
  const press = async (key: string) => {
    await page.keyboard.press(key);
    return stopNow(page);
  };
  await page.mouse.click(2, 2);
  let at: Stop | null = null;
  let into = 0;
  for (; into < 40 && at?.group == null; into++) at = await press("Tab");
  if (at?.group == null) return [`${where}: Tab never reaches the list's groups`];
  // Into the groups once: Shift-Tab leaves them at once.
  const before = await press("Shift+Tab");
  if (before?.group != null) wrong.push(`${where}: Shift-Tab from the list's stop goes to ${before.name}, still in the groups`);
  await press("Tab");
  const open = await openNow(page);
  if (open !== null) {
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("detail")!.hidden);
  }
  const every = await listControls(page);
  const reached: Stop[] = [];
  const order = (a: Stop, b: Stop, how: string) => {
    const out = outOfOrder(a, b);
    if (out) wrong.push(`${where}: ${how} from ${a.name} goes to ${b.name}, ${out}`);
  };

  /** Tab from `from` through its own buttons, and Shift-Tab back to it. */
  const tabThrough = async (from: Stop) => {
    let last = from;
    let n = 0;
    for (; n < 10; n++) {
      const now = await press("Tab");
      if (now === null || now.group === null) break;
      if (now.group !== from.group || (from.task !== "" && now.task !== from.task)) wrong.push(`${where}: Tab from ${from.name} goes to ${now.name}, which isn't its own`);
      await look.look(now);
      reached.push(now);
      order(last, now, "Tab");
      last = now;
    }
    for (let k = 0; k <= n; k++) await page.keyboard.press("Shift+Tab");
    const back = await stopNow(page);
    if (back?.key !== from.key) wrong.push(`${where}: Shift-Tab back past ${from.name}'s own buttons lands on ${back?.name ?? "nothing"}, not on it`);
  };

  // Up to the top.
  for (let i = 0; i < 200; i++) {
    const was = (await stopNow(page))?.key;
    if ((await press("ArrowUp"))?.key === was) break;
  }
  let stop = await stopNow(page);
  let previous: Stop | null = null;
  for (let i = 0; i < 200 && stop !== null; i++) {
    await look.look(stop);
    reached.push(stop);
    if (previous) order(previous, stop, "Down");
    await tabThrough(stop);
    // A group's first task: Left to the group's name, when the arrows don't stop on it.
    if (stop.task !== "" && previous?.group !== stop.group) {
      const group = stop.group!;
      const named = await page.evaluate((g) => document.querySelector(`#view .group[data-group="${g}"]`)?.querySelector(".group-heading, .review-clear-all") !== null, group);
      const name = await press("ArrowLeft");
      if (!named) {
        if (name?.key !== stop.key) wrong.push(`${where}: Left from ${stop.name}, in a group with no name to go to, moves the keys to ${name?.name ?? "nothing"}`);
      } else if (name === null || name.group !== group || name.task !== "") {
        wrong.push(`${where}: Left from ${stop.name} goes to ${name?.name ?? "nothing"}, not its group's name`);
      } else {
        await look.look(name);
        reached.push(name);
        order(name, stop, "the group's name, then its first task:");
        await tabThrough(name);
        const backDown = await press("ArrowDown");
        if (backDown?.key !== stop.key) wrong.push(`${where}: Down from ${name.name} goes to ${backDown?.name ?? "nothing"}, not back to ${stop.name}`);
      }
    }
    previous = stop;
    const next = await press("ArrowDown");
    if (next === null || next.key === stop.key) break;
    stop = next;
  }

  const seen = new Set(reached.map((s) => s.key));
  for (const key of every) if (!seen.has(key)) wrong.push(`${where}: the keys never reach ${key}`);
  if (typeof open === "number") await openTask(page, open);
  else if (open !== null && open.startsWith("decision ")) {
    await page.click(`.row[data-decision-id="${open.slice("decision ".length)}"] .row-title`);
    await page.waitForSelector("#detail-decision .decision-open");
  } else if (open !== null) {
    await page.click(`.row[data-reminder-id="${open.slice("reminder ".length)}"] .row-title`);
    await page.waitForSelector("#detail-reminder .reminder-open");
  }
  return wrong;
}

/** The keys put where they wait with no control under them (`selector`), as after an action: the ring all round, nothing inside changed. */
async function waiting(page: Page, where: string, selector: string): Promise<string[]> {
  await page.keyboard.press("Shift+Tab"); // As from the keys, so the ring is the keyboard's.
  const nowhere = await keysNowhere(page, { selector });
  const stop = (await stopNow(page))!;
  const mark = markAround(nowhere.shot, read(await page.screenshot()), stop.box);
  const wrong: string[] = [];
  if (!stop.visible) wrong.push(`${where}: the keys on ${selector} don't say so (:focus-visible)`);
  if (mark.thick < LEAST_MARK) wrong.push(`${where}: the keys on ${selector} show with ${mark.thick} pixels of a mark at 3:1 and 2 thick, ${LEAST_MARK} wanted`);
  const missing = Object.entries(mark.sides).filter(([, there]) => !there);
  if (missing.length > 0) wrong.push(`${where}: the ring round ${selector} is missing at the ${missing.map(([side]) => side).join(", ")}`);
  if (mark.inside > 0) wrong.push(`${where}: ${mark.inside} pixels inside ${selector} change with the keys on it, as if it were chosen`);
  return wrong;
}

// The states ---------------------------------------------------------------------------------

interface Ids {
  full: number;
  waiting: number;
  dropped: number;
  /** The run nobody watched that made the waiting task: it asks for a reminder too (Batch 34). */
  run: Parameters<Store["addTask"]>[0];
  /** A decision with a page, waiting for the person's answer (Batch 36). */
  decision: number;
}

/** A short list over the groups; a task with every setting and links; one waiting for the person's OK; ones an agent finished and dropped; one the person dropped. */
function fill(store: Store): Ids {
  const add = (title: string, due: string | null) => store.addTask(YOU, { title, due }).id;
  add("Renew the car registration", addDays(TODAY, -2));
  add("Order more coffee beans", TODAY);
  add("Plan the Lisbon trip", addDays(TODAY, 1));
  const full = store.addTask(YOU, {
    title: "Comment on the new lease spec",
    due: TODAY,
    repeat: { every: "week", interval: 1, weekdays: ["mon", "fri"] },
    suggestedAgent: "writer",
    notes: "Read it before Friday.\n\nhttps://example.com/lease/overview\n\nLast round's notes are at https://example.com/lease/history.",
  }).id;
  const { run } = unwatchedRun(store);
  const waiting = store.addTask(run, { title: "Renew both passports", due: addDays(TODAY, 3) }).id;
  const finished = store.addTask(OWN, { title: "Summarise the reading notes", due: TODAY }).id;
  store.finishTask(OWN, finished, "Wrote the summary into the weekly update draft.");
  store.dropTask(OWN, store.addTask(OWN, { title: "Tidy the photo folders", due: TODAY }).id);
  const dropped = add("Return the library books", addDays(TODAY, -3));
  store.dropTask(YOU, dropped);
  // Decisions (Batch 36): one with a page; another name, so its group has a heading Left reaches too.
  const decision = ask(store, asking("Home office", "Buy the second desk now?", { files: ["https://example.com/desks"] })).id;
  ask(store, asking("Blog", "Publish part 2 on Friday?", { reason: "publishes_or_shares" }));
  return { full, waiting, dropped, run, decision };
}

async function tab(page: Page, key: "tasks" | "review" | "done") {
  await page.click(`.tab[data-tab='${key}']`);
  await waitForScreen(page, (s) => s.tab === key, key);
}

/** The kinds of control on each surface pictured so far, in each mode. */
const pictured = { light: new Set<string>(), dark: new Set<string>() };

async function bothModes(page: Page, where: string, also?: () => Promise<string[]>): Promise<string[]> {
  const wrong: string[] = [];
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    wrong.push(...(await walk(page, `${where}, ${scheme}`, pictured[scheme])));
    if (also) wrong.push(...(await also()).map((line) => line.replace(/^/, `${scheme}: `)));
    wrong.push(...(await walkList(page, `${where}, ${scheme}`, pictured[scheme])));
  }
  await page.emulateMedia({ colorScheme: "light" });
  return wrong;
}

test("Tab reaches every control in the order of the screen, comes back round, and always shows where the keys are, light and dark", async (t) => {
  let ids: Ids | undefined;
  let reminder = 0;
  const { app, page } = await launchWithReminders(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (store) => void (ids = fill(store)),
    reminders: async (store) => void (reminder = (await waitingReminder(store, ids!.run, "personal", { title: "Pick up the cake", note: "From the bakery.", day: addDays(TODAY, 1), time: "17:00" })).id),
  });
  await firstDrawn(page);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(900, 640));
  await page.waitForFunction(() => document.body.clientWidth === 900);
  const wrong: string[] = [];

  wrong.push(...(await bothModes(page, "the list, no task open")));

  await openTask(page, ids!.full);
  await page.waitForSelector("#detail .note-link");
  wrong.push(
    ...(await bothModes(page, "an open task", async () => [
      ...(await waiting(page, "an open task", "#view")),
      ...(await waiting(page, "an open task", "#detail .task-actions")),
    ])),
  );

  await tab(page, "review");
  await openTask(page, ids!.waiting);
  await page.waitForSelector("#detail .facts-waiting");
  wrong.push(...(await bothModes(page, "Review, a task waiting for your OK open")));

  // A reminder waiting for your OK, opened (Batch 34).
  await page.click(`.row[data-reminder-id="${reminder}"] .row-title`);
  await page.waitForSelector("#detail-reminder .waiting-approve");
  wrong.push(...(await bothModes(page, "Review, a reminder waiting for your OK open")));

  // The Decisions tab (Batch 36), a decision open: its file's button, the answer buttons, the box.
  await page.click(".tab[data-tab='decisions']");
  await page.click(`.row[data-decision-id="${ids!.decision}"] .row-title`);
  await page.waitForSelector("#detail-decision .decision-answer");
  wrong.push(...(await bothModes(page, "Decisions, a decision open")));

  await tab(page, "done");
  await openTask(page, ids!.dropped);
  await page.waitForSelector("#detail .edit-restore");
  wrong.push(...(await bothModes(page, "Done, a dropped task open")));

  const before = app.windows().length;
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("help")!.click());
  const help = await (async () => {
    for (let i = 0; i < 100 && app.windows().length === before; i++) await page.waitForTimeout(50);
    return app.windows()[app.windows().length - 1]!;
  })();
  await help.waitForSelector(".help-body a");
  await help.setViewportSize({ width: 900, height: 640 }).catch(() => undefined);
  wrong.push(...(await bothModes(help, "Help")));

  // Settings, in its own window (Batch 19, item 2).
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("settings")!.click());
  const settings = await (async () => {
    for (let i = 0; i < 100 && !app.windows().some((w) => w.url().endsWith("/settings.html")); i++) await page.waitForTimeout(50);
    return app.windows().find((w) => w.url().endsWith("/settings.html"))!;
  })();
  // The Reminders menus are Tab stops only once their lists are read, so wait for them (under load they come late).
  await settings.waitForFunction(() => document.getElementById("work-note")!.textContent !== "" && document.getElementById("reminders")!.hasAttribute("data-drawn"));
  wrong.push(...(await bothModes(settings, "Settings")));

  assert.deepEqual(wrong, [], `Tab and the keys' mark:\n${wrong.join("\n")}`);
});

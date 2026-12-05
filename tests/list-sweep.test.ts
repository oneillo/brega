// The sweep (Batch 10, item 3): the window from the narrowest the app allows
// to a very wide one, with the divider at both ends, light and dark, a task
// open and none, on Tasks, Review, Decisions (Batch 36) and Done. Nowhere may two controls overlap,
// or words be cut but by "…". A handful of widths, not every pixel, so it
// stays fast. It reads the page by the shell's ids and the rows' classes
// only, so it holds for every part's drawing. One hidden app, on a
// throwaway folder with the test agents.
//
// And the rows use the room they have (Batch 13, L-9 and L-11): a title
// with nothing beside it has the whole line; a title and its quiet words
// that fit on one line share it; a waiting task's title that fits its line
// is never cut. Except at the narrowest list, under 360 pixels (Batch 26,
// A-7): there every row has one shape, its quiet words under its title, the
// title with the whole line, and on the Tasks tab the quiet words start
// where the title starts.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { addDays, type Actor, type Store } from "../src/store/index.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { launchApp } from "./helpers/window.ts";
import { unwatchedRun } from "./security-window-helpers.ts";
import { TODAY } from "./window-edit-helpers.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";
import { ask, asking, handOff } from "./helpers/decisions.ts";

/** The narrowest window (src/main/main.ts) to a very wide one. */
const WIDTHS = [560, 761, 1000, 1600, 2400];

interface Ids {
  long: number;
  dropped: number;
  rent: number;
  car: number;
  bank: number;
  waiting: number;
  /** A decision with a long question, a page and three options (Batch 36). */
  decision: number;
}

function fill(store: Store): Ids {
  const add = (title: string, due: string | null, more: { who?: string; notes?: string } = {}, actor: Actor = YOU) => store.addTask(actor, { title, due, ...more }).id;
  add("Renew the car registration before the end of the month, with the new insurance papers", addDays(TODAY, -2));
  const long = add("Write the long reply to the landlord about the broken boiler, the deposit and the dates", TODAY, {
    notes: "Read his last two emails first.\n\nThe lease: ~/Documents/lease-2026.pdf\nThe boiler report: https://example.com/reports/boiler-inspection-2026-11\n\nAsk about the deposit, the dates, and who pays for the repair.",
  });
  // Short, with its day: one line beside it, however narrow the list (L-11).
  const rent = add("Pay rent", addDays(TODAY, -1));
  // Just under 160 pixels, with a short day: one line at the smallest window too (Batch 15, item 3).
  const car = add("Renew the car registration", addDays(TODAY, -2));
  const [bank] = ["Call the bank about the new card", "Order more coffee beans", "Book a physio appointment"].map((title) => add(title, TODAY));
  const running = add("Draft the blog intro about why a to-do app should stay light and small", TODAY);
  const { session } = store.startSession(YOU, running, "writer");
  store.setSessionPlace(YOU, session.id, "pane-1");
  add("Plan next week's training block", addDays(TODAY, 1), { who: "trainer" });
  add("Book the dentist for a check-up and a clean", addDays(TODAY, 4));
  add("Sort the photos from the summer trip into albums", null);
  const warranty = add("Find the dishwasher warranty in the receipts folder", null, {}, OWN);
  store.finishTask(OWN, warranty, "Found it in the receipts folder, scanned both pages, saved them to Documents as warranty-dishwasher.pdf, and noted that it runs out next March.");
  const post = add("Draft the newsletter for November", null);
  const writing = store.startSession(YOU, post, "writer").session;
  store.finishTask({ kind: "started session", via: "connector", session: writing }, post, "Drafted it, with the three links he asked for.");
  store.finishTask(YOU, add("Pay the electricity bill", addDays(TODAY, -1)), "Paid online.");
  const dropped = add("Return the library books, all four of them, before the fine goes up again", addDays(TODAY, -3));
  store.dropTask(YOU, dropped);
  // Waiting for the person's OK, with who made it, its day and Dismiss beside the title (L-9).
  const waiting = add("Renew both passports before March", addDays(TODAY, 3), {}, unwatchedRun(store).run);
  // Decisions (Batch 36): a long question with a page and three long options, one from a hand-off nobody watched, one not confirmed for a week.
  const decision = ask(
    store,
    asking("Home office and the spare room", "Buy the second standing desk now, at $420, before the sale ends on Sunday night?", {
      files: ["https://example.com/desks/standing-desk-comparison-2026", "~/Documents/desks.md"],
      options: [
        { name: "Buy it now, at $420, the same model as the first one", means: "The same desk as the first one, on sale until Sunday.", changes: "Two matching desks this week; December's home budget is used up." },
        { name: "Wait for the January sale", means: "Likely about $80 less, but not certain.", changes: "The second desk comes in about six weeks; the room stays half set up." },
        { name: "Skip it and keep the old table", means: "Nothing is bought.", changes: "Nothing is spent; the layout plan is redone for one desk." },
      ],
    }),
  ).id;
  const trainer = handOff(store);
  ask(store, asking("Training block", "Move Thursday's heavy day to Saturday?", { reason: "needs_time" }), new Date(), trainer.actor, trainer.key, true);
  ask(store, asking("Home office and the spare room", "Cancel the old scanner's cloud plan and delete its stored scans?", { reason: "deletes_data" }), new Date(Date.now() - 9 * 86_400_000));
  return { long, dropped, rent, car, bank: bank!, waiting, decision };
}

async function size(app: ElectronApplication, page: Page, width: number) {
  await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 700), width);
  await page.waitForFunction((w) => document.body.clientWidth === w, width);
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

/** Drag the divider as far as it goes; false when there is no pane. */
async function dividerTo(page: Page, end: "left" | "right", width: number): Promise<boolean> {
  const line = await page.locator("#divider").boundingBox();
  if (!line || line.height === 0) return false;
  const y = line.y + 300;
  await page.mouse.move(line.x + line.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(end === "left" ? 0 : width - 1, y, { steps: 3 });
  await page.mouse.up();
  await page.evaluate(() => new Promise(requestAnimationFrame));
  return true;
}

async function showTab(page: Page, tab: string) {
  await page.click(`#tabs [data-tab='${tab}']`);
  await page.waitForFunction((k) => document.getElementById("view")!.dataset.tab === k, tab);
}

async function closeTask(page: Page) {
  if (await page.locator("#detail").isHidden()) return;
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Escape");
  await page.locator("#detail").waitFor({ state: "hidden" });
}

async function openRow(page: Page, id: number) {
  await page.click(`#view .row[data-task-id='${id}'] .row-title`);
  await page.waitForSelector(`#view .row[data-task-id='${id}'][aria-selected='true']`);
  await page.locator("#detail").waitFor({ state: "visible" });
}

/** What is wrong where the window stands now: controls that overlap, and words cut without "…". */
const scan = (page: Page) =>
  page.evaluate(() => {
    const problems: string[] = [];
    const name = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${[...el.classList].map((c) => `.${c}`).join("")} "${(el.textContent ?? "").trim().slice(0, 30)}"`;
    const shown = (el: Element) => {
      const s = getComputedStyle(el);
      return el.getClientRects().length > 0 && s.visibility !== "hidden" && Number(s.opacity) > 0;
    };
    /** The part of an element that can be seen: its box, cut by every box around it that clips, and by the window. */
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

    // No two controls overlap (one inside another, as a box in its label, is fine).
    const controls = [...document.querySelectorAll("button, input, select, textarea, a[href], [role='separator'], .row-tag, .row-who, .row-due, .row-by")]
      .filter((el) => !el.closest("#notice") && shown(el))
      .map((el) => ({ el, box: seen(el) }))
      .filter((c): c is { el: Element; box: { l: number; t: number; r: number; b: number } } => c.box !== null);
    for (let i = 0; i < controls.length; i++) {
      for (let j = i + 1; j < controls.length; j++) {
        const [a, b] = [controls[i]!, controls[j]!];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        // A field's own button drawn inside it (a day's clear button), on purpose.
        const within = (x: typeof a.box, y: typeof a.box) => x.l >= y.l - 0.5 && x.r <= y.r + 0.5 && x.t >= y.t - 0.5 && x.b <= y.b + 0.5;
        const field = (el: Element) => el.matches("input, textarea, select");
        if (a.el.parentElement === b.el.parentElement && ((field(a.el) && within(b.box, a.box)) || (field(b.el) && within(a.box, b.box)))) continue;
        const across = Math.min(a.box.r, b.box.r) - Math.max(a.box.l, b.box.l);
        const down = Math.min(a.box.b, b.box.b) - Math.max(a.box.t, b.box.t);
        if (across > 0.5 && down > 0.5) problems.push(`${name(a.el)} overlaps ${name(b.el)}`);
      }
    }

    // No words cut but by "…": none run past their own box, or past a box that clips them.
    for (const el of document.querySelectorAll("body *")) {
      if (el.closest("#notice") || ["INPUT", "TEXTAREA", "SELECT", "OPTION", "SCRIPT", "STYLE"].includes(el.tagName)) continue;
      const words = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "");
      if (!words || !shown(el)) continue;
      const s = getComputedStyle(el);
      // Words for VoiceOver only (the facts' names), clipped to a pixel on purpose: never seen, so never cut.
      if (s.clipPath !== "none" && el.getBoundingClientRect().width <= 1) continue;
      if (s.display !== "inline" && el.scrollWidth > el.clientWidth + 1 && s.textOverflow !== "ellipsis") problems.push(`${name(el)} runs past its box`);
      const box = seen(el);
      const r = el.getBoundingClientRect();
      if (box && (r.right > box.r + 1 || r.left < box.l - 1) && s.textOverflow !== "ellipsis") problems.push(`${name(el)} is cut at the side`);
    }
    // The rows use the room they have (Batch 13, L-9 and L-11).
    const natural = (el: Element) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().width;
    };
    const narrow = document.getElementById("view")!.clientWidth < 360;
    for (const row of document.querySelectorAll("#view .row")) {
      const [title, meta, main] = [".row-title", ".row-meta", ".row-main"].map((c) => row.querySelector<HTMLElement>(c));
      if (!title || !meta || !main || !shown(row)) continue;
      const line = main.clientWidth;
      const parts = [...meta.children].filter(shown);
      if (parts.length === 0) {
        if (title.clientWidth < line - 1) problems.push(`${name(title)} has ${title.clientWidth} pixels of its ${line}-pixel line`);
        continue;
      }
      const words = natural(title);
      const beside = parts.reduce((w, p) => w + p.getBoundingClientRect().width, 0) + 8 * (parts.length - 1);
      const under = meta.getBoundingClientRect().top >= title.getBoundingClientRect().bottom - 4;
      if (narrow) {
        // The narrowest list's one shape (A-7).
        if (!under) problems.push(`${name(title)} shares its line with its quiet words in a narrow list`);
        if (title.clientWidth < line - 1) problems.push(`${name(title)} has ${title.clientWidth} pixels of its ${line}-pixel line in a narrow list`);
        const left = parts[0]!.getBoundingClientRect().left;
        if (!row.closest(".group[data-group='waiting'], .group[data-group='finished']") && Math.abs(left - title.getBoundingClientRect().left) > 0.5) problems.push(`${name(title)} has its quiet words starting off its own edge in a narrow list`);
      } else if (under && words + 8 + beside <= line - 1) problems.push(`${name(title)} and its quiet words fit on one line (${Math.ceil(words + 8 + beside)} of ${line} pixels) but take two`);
      if (row.closest(".group[data-group='waiting']") && words <= line && title.scrollWidth > title.clientWidth + 1) problems.push(`${name(title)} is cut, though it fits its line`);
    }
    // And nothing scrolls sideways.
    for (const id of ["view", "detail", "top"]) {
      const el = document.getElementById(id)!;
      if (shown(el) && el.scrollWidth > el.clientWidth + 1) problems.push(`#${id} scrolls sideways`);
    }
    return problems;
  });

test("from the narrowest window to a very wide one, divider at both ends, light and dark: no controls overlap and no words are cut but by '…'", async (t) => {
  let ids: Ids | undefined;
  const { app, page } = await launchApp(t, { env: { TASKS_AGENTS_DIR: TEST_AGENTS }, prepare: (s) => void (ids = fill(s)) });
  await page.waitForSelector("#view .row");
  const states: { name: string; set: () => Promise<void> }[] = [
    {
      name: "Tasks, All, none open",
      set: async () => {
        await showTab(page, "tasks");
        await closeTask(page);
        await page.click("#view [data-whose='all']");
        await page.waitForSelector(`#view .row[data-task-id='${ids!.long}']`);
      },
    },
    { name: "Tasks, All, a task open", set: () => openRow(page, ids!.long) },
    {
      name: "Review, none open",
      set: async () => {
        await showTab(page, "review");
        await closeTask(page);
      },
    },
    {
      name: "Decisions, a decision open",
      set: async () => {
        await showTab(page, "decisions");
        await page.click(`#view .row[data-decision-id='${ids!.decision}'] .row-title`);
        await page.waitForSelector(`#detail-decision .decision-open[data-decision-id='${ids!.decision}']`);
      },
    },
    {
      name: "Done, a dropped task open",
      set: async () => {
        await showTab(page, "done");
        await openRow(page, ids!.dropped);
      },
    },
  ];
  // The scan sees what it is for: two buttons on each other, and words cut with no "…".
  await page.evaluate(() => {
    // Styled through the page's own objects: its rules let no style be written in the markup.
    const make = (tag: string, words: string, css: string) => {
      const el = Object.assign(document.createElement(tag), { textContent: words });
      el.style.cssText = css;
      return el;
    };
    const test = Object.assign(document.createElement("div"), { id: "sweep-test" });
    test.append(
      make("button", "One", "position:fixed;left:40px;top:300px"),
      make("button", "Two", "position:fixed;left:50px;top:302px"),
      make("div", "Words that go on", "width:40px;overflow:hidden;white-space:nowrap"),
    );
    document.getElementById("view")!.append(test);
  });
  const seen = await scan(page);
  assert.ok(seen.some((p) => p.includes('"One" overlaps') && p.includes('"Two"')), "the scan sees an overlap");
  assert.ok(seen.some((p) => p.includes('"Words that go on" runs past its box')), "the scan sees words cut");
  await page.evaluate(() => document.getElementById("sweep-test")!.remove());

  // Batch 13's two rows, where they were seen, the divider where it starts.
  const rowLook = (id: number) =>
    page.evaluate((id) => {
      const row = document.querySelector(`#view .row[data-task-id='${id}']`)!;
      const [title, meta, main] = [".row-title", ".row-meta", ".row-main"].map((c) => row.querySelector<HTMLElement>(c)!) as [HTMLElement, HTMLElement, HTMLElement];
      return { cut: title.scrollWidth > title.clientWidth + 1, oneLine: meta.getBoundingClientRect().top < title.getBoundingClientRect().bottom - 4, title: title.clientWidth, line: main.clientWidth };
    }, id);
  // L-9: Review at 900 pixels, a task waiting for the person's OK: the whole title (its quiet words and Dismiss go under it).
  await size(app, page, 900);
  await showTab(page, "review");
  await page.waitForSelector(`#view .row[data-task-id='${ids!.waiting}'] .row-dismiss`);
  assert.equal((await rowLook(ids!.waiting)).cut, false, "the waiting task's title is whole at 900 pixels");
  assert.deepEqual(await scan(page), [], "Review at 900 pixels");
  // L-11, as Batch 26's A-7 changed it: the smallest window with a task open,
  // so the list is at its narrowest. Every row there has one shape: a short
  // title's day goes under it too, as a long one's does, and the title is whole.
  await size(app, page, 560);
  await showTab(page, "tasks");
  await page.click("#view [data-whose='all']");
  await openRow(page, ids!.long);
  const rent = await rowLook(ids!.rent);
  assert.deepEqual([rent.oneLine, rent.cut, rent.title], [false, false, rent.line], "a short title has its day under it, and the whole line");
  // Batch 15, item 3, as A-7 changed it: "Renew the car registration" is whole
  // on its line, its day under it. The day is set to "Nov 11" here, as the
  // real one changes with the date the tests run on.
  await page.evaluate((id) => {
    document.querySelector(`#view .row[data-task-id='${id}'] .row-due`)!.textContent = "Nov 11";
    return new Promise(requestAnimationFrame);
  }, ids!.car);
  const car = await rowLook(ids!.car);
  assert.deepEqual([car.oneLine, car.cut], [false, false], `"Renew the car registration" has "Nov 11" under it, the title whole (${car.title} of ${car.line} pixels)`);
  const bank = await rowLook(ids!.bank);
  assert.equal(bank.title, bank.line, "a title with no day beside it has the whole line");
  assert.deepEqual(await scan(page), [], "the narrow list");

  const problems = new Set<string>();
  let looks = 0;
  for (const state of states) {
    for (const width of WIDTHS) {
      await size(app, page, width);
      await state.set();
      for (const end of ["left", "right"] as const) {
        const pane = await dividerTo(page, end, width);
        for (const scheme of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme: scheme });
          for (const problem of await scan(page)) problems.add(`${state.name}, ${width}, divider ${pane ? end : "none"}, ${scheme}: ${problem}`);
          looks++;
        }
        if (!pane) break;
      }
      await page.emulateMedia({ colorScheme: "light" });
    }
  }
  assert.ok(looks >= 60, `looked ${looks} times`);
  assert.deepEqual([...problems].slice(0, 20), [], `${problems.size} problems`);
});

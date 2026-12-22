// Every word and every control's edge reads against what it sits on, light
// and dark (Batch 11, G-3, G-7, G-16 and G-17; WCAG 2.2, 1.4.3 and 1.4.11),
// in the real app, hidden, on a throwaway folder with the test agents. Then
// again with the Mac's "Increase contrast" on (Batch 13, item 2), emulated
// through the query style.css reads (prefers-contrast: more), against the
// stronger wants below (WCAG 2.2, 1.4.6, for the words).
//
// Measured from the colours the window draws: each element's computed
// colours, with their alpha and every opacity on the way laid over the
// backgrounds behind it, in its main states (the list with Show deferred on
// and a deferred row; an open task with every setting, a link and an agent's
// words; Review with a task waiting for the person's OK open and rows an agent
// finished; Review with reminders waiting for it (Batch 34: one whose time
// passed and whose send failed, opened, and one whose list Settings no longer
// names); Done with a dropped row and an agent's words; Batch 36's Decisions
// tab, with a row not confirmed for a week and one a run nobody watched
// asked, a decision open with its options and a file's button, and an
// answered one open). What it wants:
// - words 4.5:1, large words (24 pixels, or 18.66 and bold) 3:1;
// - a control's edge 3:1 against the surface outside it, or its fill, where
//   the fill is what shows it (Start, Approve); the divider against both sides;
// - marks 3:1: the bar beside quoted words (against the surface outside it
//   and its own fill), in every agent's colour; the open row's bar; dots;
// - the focus ring 3:1, with the keys on each control in turn, against what
//   it is drawn on (outside the control, or inside it for a ring drawn in);
//   the divider's line, with the keys on it, against both sides.
// With Increase contrast: words 7:1 (large 4.5:1), edges and rings 4.5:1;
// and (Batch 15, item 2) the bars in an agent's colour and the other marks
// 4.5:1, and the edges of the boxes that say where a task stands (handed
// back, stopped, a Start that failed or is greyed, waiting for your OK) and
// of the notice 4.5:1 against what is around them. As usual, those boxes
// and the notice aren't measured, as before.
// Help's window, and Settings' (Batch 19), are measured the same way, light and dark, as usual and with
// Increase contrast (Batch 15): its words (the drawing's words against the
// boxes they sit in), its links' focus rings, and with Increase contrast
// its key chips' and drawing's edges.
// Greyed controls, their names and the placeholders of greyed boxes are
// exempt, as WCAG says; the Mac draws the tick boxes, so they aren't measured.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { writeChosenLists } from "../src/main/reminder-lists.ts";
import { readChosenLists, RemindersError, type RemindersBridge } from "../src/reminders/types.ts";
import { approveReminder } from "../src/store/approve.ts";
import { addDays, type Store } from "../src/store/index.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { launchWithReminders, UNREACHED, waitingReminder } from "./helpers/waiting-reminders.ts";
import { unwatchedRun } from "./security-window-helpers.ts";
import { chooseMenu, openTask, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";
import { decide } from "../src/main/decisions.ts";
import { ask, asking, handOff } from "./helpers/decisions.ts";

/** The least contrast each kind wants: as usual, and with Increase contrast. */
interface Need {
  words: number;
  large: number;
  edges: number;
  marks: number;
  rings: number;
  /** The edges of the boxes about a task, and of the notice; 0, not measured. */
  boxes: number;
}
const USUAL: Need = { words: 4.5, large: 3, edges: 3, marks: 3, rings: 3, boxes: 0 };
const MORE: Need = { words: 7, large: 4.5, edges: 4.5, marks: 4.5, rings: 4.5, boxes: 4.5 };

/** The agents' six colours (lists.css), each tried as a quote's bar on every surface a bar sits on. */
const COLOURS = ["peach", "sky", "mint", "lilac", "ochre", "rose"];

interface Ids {
  full: number;
  waiting: number;
  finished: number;
  /** The run nobody watched that made the waiting task: it asks for reminders too (Batch 34). */
  run: Parameters<Store["addTask"]>[0];
  /** Decisions (Batch 36): one waiting for the person's answer, with a page, and one they answered. */
  desk: number;
  answered: number;
}

/** Tasks for every look measured: a deferred one, one with every setting and a link, one waiting for the person's OK, one an agent finished, one an agent dropped, one the person dropped. */
function fill(store: Store): Ids {
  const add = (title: string, due: string | null) => store.addTask(YOU, { title, due }).id;
  add("Renew the car registration", addDays(TODAY, -2));
  add("Order more coffee beans", TODAY);
  add("Plan the Lisbon trip", addDays(TODAY, 1));
  // Due today, back tomorrow: shown in Today, an open group, with Show deferred.
  store.addTask(YOU, { title: "Water the ferns", due: TODAY, deferUntil: addDays(TODAY, 1) });
  store.addTask(YOU, { title: "Ask Writer for the intro", due: TODAY, deferUntil: addDays(TODAY, 1), who: "writer" });
  const full = store.addTask(YOU, {
    title: "Comment on the new lease spec",
    deferUntil: addDays(TODAY, -1),
    due: TODAY,
    repeat: { every: "week", interval: 1, weekdays: ["mon", "wed", "fri"] },
    who: "writer",
    suggestedAgent: "trainer",
    notes: "Read it before Friday.\n\nhttps://example.com/lease/overview",
  }).id;
  store.addTrailLine(OWN, full, "Read the first half; the second needs your call on the scoring.");
  const { run } = unwatchedRun(store);
  const waiting = store.addTask(run, { title: "Renew both passports", due: addDays(TODAY, 3), notes: "Both expire in March." }).id;
  const finished = store.addTask(OWN, { title: "Summarise the reading notes", due: TODAY }).id;
  store.finishTask(OWN, finished, "Wrote the summary into the weekly update draft.");
  const gaveUp = store.addTask(OWN, { title: "Tidy the photo folders", due: TODAY }).id;
  store.dropTask(OWN, gaveUp);
  store.dropTask(YOU, add("Return the library books", addDays(TODAY, -3)));
  // Decisions (Batch 36): one not confirmed for nine days, one from a hand-off nobody watched, one with a page, one answered.
  ask(store, asking("Home office", "Cancel the old scanner's cloud plan?", { reason: "deletes_data" }), new Date(Date.now() - 9 * 86_400_000));
  const trainer = handOff(store);
  ask(store, asking("Training block", "Move Thursday to Saturday?", { reason: "needs_time" }), new Date(), trainer.actor, trainer.key, true);
  const desk = ask(store, asking("Home office", "Buy the second desk now?", { files: ["https://example.com/desks"] })).id;
  const blog = ask(store, asking("Blog", "Publish part 2 on Friday?", { reason: "publishes_or_shares" }));
  decide(store, { op: "answer", id: blog.id, option: 1, words: "Hold it a week.", seen: blog.wordsAt });
  return { full, waiting, finished, run, desk, answered: blog.id };
}

/** Every word, edge and mark short of its contrast now, as lines that say what, where and how far. Runs in the page. */
function shortfalls(page: Page, where: string, colours: string[], need: Need): Promise<{ short: string[]; counted: { words: number; edges: number; marks: number; rings: number; boxes: number } }> {
  return page.evaluate(
    ({ where, colours, need }) => {
      type Rgba = [number, number, number, number];
      const read = (css: string): Rgba => {
        let m = /^rgba?\(([^)]*)\)$/.exec(css);
        if (m) {
          const p = m[1]!.split(/[\s,/]+/).filter(Boolean).map(Number);
          return [p[0]!, p[1]!, p[2]!, p[3] ?? 1];
        }
        m = /^color\(srgb ([^)]*)\)$/.exec(css);
        if (m) {
          const p = m[1]!.split(/[\s/]+/).filter(Boolean).map(Number);
          return [p[0]! * 255, p[1]! * 255, p[2]! * 255, p[3] ?? 1];
        }
        throw new Error(`${where}: can't read the colour ${css}`);
      };
      /** `top` laid over the solid `under`, at `alpha` (the colour's own times any opacity). */
      const over = (top: Rgba, under: Rgba, alpha = top[3]): Rgba => [0, 1, 2].map((i) => top[i]! * alpha + under[i]! * (1 - alpha)).concat(1) as Rgba;
      const lum = (c: Rgba) => {
        const lin = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
        return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
      };
      const ratio = (a: Rgba, b: Rgba) => {
        const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
        return Math.round(((x! + 0.05) / (y! + 0.05)) * 100) / 100;
      };
      const hex = (c: Rgba) => `#${c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
      const name = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${[...el.classList].map((c) => `.${c}`).join("")}${el.getAttribute("aria-label") ? `[${el.getAttribute("aria-label")}]` : ""}`;

      /**
       * The colours of an element's layers, from the page down to it: what is
       * under each (`under`), what is drawn inside it (`inside`), and its opacity.
       */
      const layers = (el: Element) => {
        const chain: Element[] = [];
        for (let n: Element | null = el; n; n = n.parentElement) chain.unshift(n);
        let under = read(getComputedStyle(document.body).backgroundColor);
        return chain.map((n) => {
          const s = getComputedStyle(n);
          const inside = over(read(s.backgroundColor), under);
          const layer = { under, inside, opacity: Number(s.opacity) };
          under = inside;
          return layer;
        });
      };
      /** Two colours as drawn: each laid over `el`'s inside, then every opacity from `el` out to the page. */
      const drawn = (el: Element, ...tops: Rgba[]): Rgba[] => {
        const stack = layers(el);
        let out = tops.map((t) => over(t, stack[stack.length - 1]!.inside));
        for (let i = stack.length - 1; i >= 0; i--) {
          const { opacity, under } = stack[i]!;
          if (opacity < 1) out = out.map((c) => over(c, under, opacity));
        }
        return out;
      };
      /** The solid surface an element sits on: its parent's inside, through every opacity. */
      const surface = (el: Element): Rgba => drawn(el.parentElement!, [0, 0, 0, 0])[0]!;
      const opacity = (el: Element) => {
        let o = 1;
        for (let n: Element | null = el; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
        return o;
      };
      const shown = (el: Element) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        // Not drawn, or drawn for VoiceOver only (a pixel square, clipped). A line a pixel wide (the divider) is drawn.
        return el.getClientRects().length > 0 && s.visibility !== "hidden" && r.width >= 1 && r.height >= 1 && r.width * r.height > 1 && opacity(el) > 0 && el.closest("[style*='clip-path'], dt") === null && s.clipPath === "none";
      };
      const greyed = (el: Element) => {
        if (el.closest(":disabled, [aria-disabled='true']")) return true;
        // A setting's name over controls that are all greyed (Defer until on a done task).
        const field = el.closest(".edit-field");
        const controls = field ? [...field.querySelectorAll<HTMLInputElement>("input, select, textarea, button")] : [];
        return el.classList.contains("edit-label") && controls.length > 0 && controls.every((c) => c.disabled);
      };

      const short: string[] = [];
      const counted = { words: 0, edges: 0, marks: 0, rings: 0, boxes: 0 };
      const want = (what: string, value: number, need: number, detail: string) => {
        if (value < need) short.push(`${where}: ${what} is ${value}:1, ${need}:1 wanted (${detail})`);
      };

      // Words: every element with words of its own, a box's typed words, a list's choice, an empty box's placeholder.
      for (const el of document.body.querySelectorAll("*")) {
        if (["SCRIPT", "STYLE", "OPTION", "OPTGROUP", "BR"].includes(el.tagName) || !shown(el) || greyed(el)) continue;
        const s = getComputedStyle(el);
        const box = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el : null;
        if (box && ["checkbox", "radio"].includes(box.type)) continue;
        const own = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "");
        let colour: string | null = null;
        let what = "words";
        if (box && box.value === "" && box.placeholder) {
          colour = getComputedStyle(el, "::placeholder").color;
          what = `placeholder "${box.placeholder}"`;
        } else if (own || box || el instanceof HTMLSelectElement) colour = s.color;
        if (colour === null) continue;
        const size = parseFloat(s.fontSize);
        const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
        const text = (box?.value || box?.placeholder || el.textContent || "").trim().slice(0, 40);
        if (el instanceof SVGElement) {
          // Words in a drawing (Help's): drawn in their fill, on the page or any box of the drawing, the weakest counted.
          const ink = read(s.fill);
          const unders = [surface(el.closest("svg")!), ...[...el.closest("svg")!.querySelectorAll("rect")].map((r) => over(read(getComputedStyle(r).fill), surface(el.closest("svg")!)))];
          const worst = unders.map((u) => ({ value: ratio(ink, u), u })).sort((a, b) => a.value - b.value)[0]!;
          counted.words++;
          want(`${what} of ${name(el)} "${text}"`, worst.value, large ? need.large : need.words, `${hex(ink)} on ${hex(worst.u)}`);
          continue;
        }
        const [ink, under] = drawn(el, read(colour), [0, 0, 0, 0]);
        counted.words++;
        want(`${what} of ${name(el)} "${text}"`, ratio(ink!, under!), large ? need.large : need.words, `${hex(ink!)} on ${hex(under!)}`);
      }

      // Edges: every control drawn with an edge, against the surface outside it.
      const controls = document.body.querySelectorAll("a[href], button, input, select, textarea, [tabindex]:not([tabindex='-1']), [role='separator']");
      for (const el of controls) {
        if (!shown(el) || greyed(el)) continue;
        if (el instanceof HTMLInputElement && ["checkbox", "radio"].includes(el.type)) continue;
        const s = getComputedStyle(el);
        if (el.getAttribute("role") === "separator") {
          // A line between two surfaces: its fill against each.
          const line = drawn(el, read(s.backgroundColor))[0]!;
          for (const side of [el.previousElementSibling, el.nextElementSibling]) {
            if (!side || side.getClientRects().length === 0) continue;
            counted.edges++;
            const next = drawn(side, [0, 0, 0, 0])[0]!;
            want(`the edge of ${name(el)} beside ${name(side)}`, ratio(line, next), need.edges, `${hex(line)} on ${hex(next)}`);
          }
          continue;
        }
        // Each side drawn with an edge; the weakest one counts.
        const outside = surface(el);
        const [fill] = drawn(el, [0, 0, 0, 0]);
        let worst: { value: number; detail: string } | null = null;
        for (const side of ["top", "right", "bottom", "left"]) {
          const width = parseFloat(s.getPropertyValue(`border-${side}-width`));
          const style = s.getPropertyValue(`border-${side}-style`);
          const edgeColour = read(s.getPropertyValue(`border-${side}-color`));
          if (width < 1 || style === "none" || style === "hidden" || edgeColour[3] === 0) continue;
          const [edge] = drawn(el, edgeColour);
          const value = Math.max(ratio(edge!, outside), ratio(fill!, outside));
          if (worst === null || value < worst.value) worst = { value, detail: `edge ${hex(edge!)}, fill ${hex(fill!)}, on ${hex(outside)}` };
        }
        if (worst === null) continue;
        counted.edges++;
        want(`the edge of ${name(el)}`, worst.value, need.edges, worst.detail);
      }

      // Marks: the bar beside quoted words, against the surface outside it and its own fill.
      const bar = (el: Element) => {
        const s = getComputedStyle(el);
        if (parseFloat(s.borderLeftWidth) < 1) return;
        const outside = surface(el);
        const [line, fill] = drawn(el, read(s.borderLeftColor), [0, 0, 0, 0]);
        counted.marks++;
        const colour = (el as HTMLElement).dataset.colour ?? "no agent colour";
        want(`the bar of ${name(el)} (${colour}) on its surface`, ratio(line!, outside), need.marks, `${hex(line!)} on ${hex(outside)}`);
        want(`the bar of ${name(el)} (${colour}) by its words`, ratio(line!, fill!), need.marks, `${hex(line!)} by ${hex(fill!)}`);
      };
      for (const el of document.querySelectorAll(".quoted, .trail-said, .finished-by-said, .start-last")) if (shown(el)) bar(el);
      // Each agent colour, as a bar on the pane, in a hand-back's calm box and in a stopped session's warm one.
      const detail = document.querySelector<HTMLElement>("#detail:not([hidden])");
      if (detail && colours.length > 0) {
        const tried: HTMLElement[] = [];
        const start = document.getElementById("detail-start")!;
        const trail = document.getElementById("detail-trail")!;
        const boxes = ["start-back", "start-stopped"].map((kind) => {
          const box = document.createElement("div");
          box.className = kind;
          start.append(box);
          tried.push(box);
          return box;
        });
        for (const colour of colours) {
          for (const [kind, where] of [["trail-said", trail], ["finished-by-said", trail], ["start-last", boxes[0]!], ["start-last", boxes[1]!]] as const) {
            const said = document.createElement("p");
            said.className = kind;
            said.dataset.colour = colour;
            said.textContent = "Words an agent wrote.";
            where.append(said);
            tried.push(said);
          }
        }
        for (const el of tried) if (el.matches(".trail-said, .finished-by-said, .start-last")) bar(el);
        for (const el of tried) el.remove();
      }
      // The open row's bar, and the dots that say where something stands.
      for (const row of document.querySelectorAll(".row[aria-selected='true']")) {
        const s = getComputedStyle(row, "::before");
        if (s.content === "none") continue;
        counted.marks++;
        const [mark, under] = drawn(row, read(s.backgroundColor), [0, 0, 0, 0]);
        want(`the open row's bar`, ratio(mark!, under!), need.marks, `${hex(mark!)} on ${hex(under!)}`);
      }
      for (const el of document.querySelectorAll(".start-dot, .notice-dot, .row-running, .row[data-status='dropped'] .row-done")) {
        const fill = read(getComputedStyle(el).backgroundColor);
        if (!shown(el) || fill[3] === 0) continue;
        counted.marks++;
        const [mark] = drawn(el.parentElement!, fill);
        const outside = surface(el);
        want(`the mark ${name(el)}`, ratio(mark!, outside), need.marks, `${hex(mark!)} on ${hex(outside)}`);
      }
      // With Increase contrast, the edges of the boxes that say where a task
      // stands and of the notice (Batch 15, item 2), against the surface
      // outside each (the notice also against the pane it may float over),
      // or the fill, where the fill is what shows the box. Each box an open
      // task can show is tried in the open task's top, and the notice with
      // words of its own when none shows.
      if (need.boxes > 0) {
        const tried: Element[] = [];
        const start = document.querySelector<HTMLElement>("#detail:not([hidden]) #detail-start");
        if (start) {
          for (const kind of ["start-back", "start-stopped", "start-failed", "start-off"]) {
            const box = document.createElement("div");
            box.className = kind;
            box.textContent = "Words about the task.";
            start.append(box);
            tried.push(box);
          }
        }
        // Help's window has none.
        const notice = document.getElementById("notice");
        const quiet = notice !== null && notice.childNodes.length === 0;
        if (quiet) notice.textContent = "A notice.";
        const pane = document.querySelector("#detail:not([hidden])");
        // Help's key chips and its drawing's boxes (review R-3).
        for (const rect of document.querySelectorAll(".help-diagram rect")) {
          const s = getComputedStyle(rect);
          const outside = surface(rect.closest("svg")!);
          const [edge, fill] = [read(s.stroke), read(s.fill)].map((c) => over(c, outside));
          counted.boxes++;
          want(`the edge of ${name(rect)}`, Math.max(ratio(edge!, outside), ratio(fill!, outside)), need.boxes, `edge ${hex(edge!)}, fill ${hex(fill!)}, on ${hex(outside)}`);
        }
        for (const el of [...document.querySelectorAll(".start-back, .start-stopped, .start-failed, .start-off, .facts-waiting, .help-body kbd"), ...(notice ? [notice] : [])]) {
          if (!shown(el)) continue;
          const s = getComputedStyle(el);
          const [edge, fill] = drawn(el, read(s.borderTopColor), [0, 0, 0, 0]);
          const outsides = [surface(el), ...(el === notice && pane ? [drawn(pane, [0, 0, 0, 0])[0]!] : [])];
          for (const outside of outsides) {
            counted.boxes++;
            want(`the edge of ${name(el)}`, Math.max(ratio(edge!, outside), ratio(fill!, outside)), need.boxes, `edge ${hex(edge!)}, fill ${hex(fill!)}, on ${hex(outside)}`);
          }
        }
        if (quiet) notice.textContent = "";
        for (const el of tried) el.remove();
      }

      // The focus ring: the keys on each control in turn, as from the keys
      // (both() pressed one first, so a ring shows). Last, from the end
      // back, so Add a task's hint, shown when the keys reach it, hides
      // nothing measured before it; then the keys on nothing again.
      for (const el of [...controls].reverse()) {
        // Shown, or laid unseen by its own opacity over a part that is (Start's list, over its chevron).
        const seen = shown(el) || (Number(getComputedStyle(el).opacity) === 0 && el.parentElement !== null && shown(el.parentElement));
        if (!el.isConnected || !seen || greyed(el)) continue;
        (el as HTMLElement).focus({ preventScroll: true });
        if (document.activeElement !== el || !el.matches(":focus-visible")) continue;
        if (el.getAttribute("role") === "separator") {
          // The divider with the keys on it: its line in the accent, against each side.
          const line = drawn(el, read(getComputedStyle(el).backgroundColor))[0]!;
          for (const side of [el.previousElementSibling, el.nextElementSibling]) {
            if (!side || side.getClientRects().length === 0) continue;
            counted.rings++;
            const next = drawn(side, [0, 0, 0, 0])[0]!;
            want(`the ring of ${name(el)} beside ${name(side)}`, ratio(line, next), need.rings, `${hex(line)} on ${hex(next)}`);
          }
          continue;
        }
        // Where the ring is drawn: on the control, or for one that can't show
        // its own (a list laid unseen over Start's chevron, the masked mark of
        // a dropped row), on its part or that part's ::after.
        let ring: { holder: Element; s: CSSStyleDeclaration; inside: boolean } | null = null;
        for (let n: Element | null = el, up = 0; n && up < 3 && ring === null; n = n.parentElement, up++) {
          const own = getComputedStyle(n);
          const unseen = n === el && (opacity(n) === 0 || own.maskImage !== "none");
          const after = getComputedStyle(n, "::after");
          if (!unseen && own.outlineStyle !== "none" && parseFloat(own.outlineWidth) >= 1) ring = { holder: n, s: own, inside: parseFloat(own.outlineOffset) < 0 };
          else if (after.content !== "none" && after.outlineStyle !== "none" && parseFloat(after.outlineWidth) >= 1) ring = { holder: n, s: after, inside: true };
        }
        // A control with no ring at all is the Tab walk's to find (access-tab-walk.test.ts).
        if (ring === null) continue;
        counted.rings++;
        const [mark, fill] = drawn(ring.holder, read(ring.s.outlineColor), [0, 0, 0, 0]);
        const under = ring.inside ? fill! : surface(ring.holder);
        want(`the ring of ${name(el)}`, ratio(mark!, under), need.rings, `${hex(mark!)} on ${hex(under)}`);
      }
      (document.activeElement as HTMLElement | null)?.blur();

      // The same shortfall on several elements (seven weekday buttons) once, with how many.
      const times = new Map<string, number>();
      for (const line of short) times.set(line, (times.get(line) ?? 0) + 1);
      return { short: [...times].map(([line, n]) => (n > 1 ? `${line}, ${n} times` : line)), counted };
    },
    { where, colours, need },
  );
}

/** The least each look must have measured, so none passes by measuring nothing (boxes only with Increase contrast). Help's only controls are links, which have no edge; its boxes are its key chips and its drawing's. */
const FLOOR = { words: 20, edges: 4, rings: 4, boxes: 1 };

/** Short of contrast now, light and dark, as usual and with Increase contrast. */
async function both(page: Page, where: string, colours: string[] = [], floor = FLOOR): Promise<string[]> {
  const short: string[] = [];
  for (const contrast of ["no-preference", "more"] as const) {
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme, contrast });
      // A key first, so the keys put on each control show its ring, as from the keyboard.
      await page.keyboard.press("Shift");
      const at = `${where}, ${scheme}${contrast === "more" ? ", Increase contrast" : ""}`;
      const found = await shortfalls(page, at, colours, contrast === "more" ? MORE : USUAL);
      // Not a pass by measuring nothing.
      assert.ok(found.counted.words >= floor.words && found.counted.edges >= floor.edges && found.counted.rings >= floor.rings && found.counted.boxes >= (contrast === "more" ? floor.boxes : 0), `${at}: only ${JSON.stringify(found.counted)} measured`);
      short.push(...found.short);
    }
  }
  await page.emulateMedia({ colorScheme: "light", contrast: "no-preference" });
  return short;
}

async function tab(page: Page, key: "tasks" | "review" | "done") {
  await page.click(`.tab[data-tab='${key}']`);
  await waitForScreen(page, (s) => s.tab === key, key);
}

test("every word, edge, mark and focus ring reads against what it sits on, light and dark, as usual and with Increase contrast", async (t) => {
  let ids: Ids | undefined;
  let reminder = 0;
  const { app, page } = await launchWithReminders(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (store) => void (ids = fill(store)),
    // Every look a waiting reminder has (Batch 34): its time passed and a send failed; and its list no longer the one Settings names.
    reminders: async (store) => {
      const bins = await waitingReminder(store, ids!.run, "personal", { title: "Take the bins out", note: "Both of them.", day: addDays(TODAY, -1), time: "08:00" });
      reminder = bins.id;
      const gone: RemindersBridge = { ...UNREACHED, add: async () => Promise.reject(new RemindersError("list_gone", "The list is gone.")) };
      await approveReminder(store, gone, YOU, bins.id, bins.updatedAt).catch(() => undefined);
      await waitingReminder(store, ids!.run, "shared", { title: "Pool closes early", day: addDays(TODAY, 2) });
      const folder = store.file.replace(/\/[^/]+$/, "");
      writeChosenLists(folder, { ...readChosenLists(folder), shared: { id: "list-9", name: "Another list" } });
    },
  });
  await firstDrawn(page);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(900, 640));
  await page.waitForFunction(() => document.body.clientWidth === 900);
  // The pointer off every row and button, so nothing shows its look under the pointer.
  const away = () => page.mouse.move(2, 2);
  const short: string[] = [];

  await page.click(".show-deferred input");
  await page.waitForSelector(".row.deferred");
  await away();
  short.push(...(await both(page, "the list, with Show deferred")));

  await page.click(".whose-option[data-whose='all']");
  await openTask(page, ids!.full);
  await page.waitForSelector("#detail .note-link");
  await page.waitForSelector("#detail .trail-said");
  await away();
  short.push(...(await both(page, "a task with every setting and a link", COLOURS)));

  await tab(page, "review");
  await openTask(page, ids!.waiting);
  await page.waitForSelector("#detail .facts-waiting .quoted");
  await away();
  short.push(...(await both(page, "Review, a task waiting for your OK")));

  await page.click(`.row[data-reminder-id="${reminder}"] .row-title`);
  await page.waitForSelector("#detail-reminder .reminder-failure");
  await page.waitForSelector(".row-list.changed");
  await away();
  short.push(...(await both(page, "Review, a reminder waiting for your OK")));

  // The Decisions tab (Batch 36): a decision open, its options and a file's button; then an answered one, under Closed this week.
  await page.click(".tab[data-tab='decisions']");
  await page.click(`.row[data-decision-id="${ids!.desk}"] .row-title`);
  await page.waitForSelector("#detail-decision .decision-answer");
  await page.waitForSelector(".row-decision-line.stale");
  await away();
  short.push(...(await both(page, "Decisions, one open")));
  await page.click('.group[data-group="decided"] .group-heading');
  await page.click(`.row[data-decision-id="${ids!.answered}"] .row-title`);
  await page.waitForSelector("#detail-decision .decision-answer-box");
  await away();
  short.push(...(await both(page, "Decisions, an answered one open")));

  await tab(page, "done");
  await openTask(page, ids!.finished);
  await page.waitForSelector("#detail .finished-by-said");
  await page.waitForSelector(".row[data-status='dropped']");
  await away();
  short.push(...(await both(page, "Done, a task an agent finished")));

  // Help, in its own window (Batch 15, item 2): before, it got the colours but wasn't measured.
  const [help] = await Promise.all([app.waitForEvent("window"), chooseMenu(app, "help")]);
  await help.waitForLoadState("domcontentloaded");
  await help.locator(".help-diagram svg text").first().waitFor({ state: "attached" });
  short.push(...(await both(help, "Help", [], { words: 100, edges: 0, rings: 10, boxes: 10 })));

  // Settings, in its own window (Batch 19, item 2), with a refusal showing: its name, the folder, the line under it, the refusal, and Choose.
  await app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: ["/"] })) as typeof dialog.showOpenDialog;
  });
  const [settings] = await Promise.all([app.waitForEvent("window"), chooseMenu(app, "settings")]);
  await settings.waitForFunction(() => document.getElementById("work-note")!.textContent !== "");
  await settings.click("#work-choose");
  await settings.waitForFunction(() => !(document.getElementById("work-refused") as HTMLElement).hidden);
  await settings.mouse.move(2, 2);
  short.push(...(await both(settings, "Settings, a folder refused", [], { words: 5, edges: 1, rings: 1, boxes: 0 })));

  assert.deepEqual(short, [], `short of contrast:\n${short.join("\n")}`);

  // View > Appearance's Light and Dark get the stronger look too: the light
  // or dark left to the app, as a choice there sets it, with Increase
  // contrast emulated. And without it, the usual look.
  const strong = ["--control-line", "--accent", "--accent-ink", "--ink-soft", "--warning-ink", "--warn-line"];
  const tokens = () =>
    page.evaluate((names) => {
      const s = getComputedStyle(document.documentElement);
      return names.map((n) => s.getPropertyValue(n).trim());
    }, strong);
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme, contrast: "no-preference" });
    const usual = await tokens();
    await page.emulateMedia({ colorScheme: scheme, contrast: "more" });
    const more = await tokens();
    strong.forEach((name, i) => assert.notEqual(more[i], usual[i], `${scheme}: ${name} is stronger with Increase contrast`));
    await page.emulateMedia({ colorScheme: null, contrast: "more" });
    await app.evaluate(({ nativeTheme }, s) => void (nativeTheme.themeSource = s), scheme);
    await page.waitForFunction((dark) => matchMedia("(prefers-color-scheme: dark)").matches === dark, scheme === "dark");
    assert.deepEqual(await tokens(), more, `View > Appearance > ${scheme === "dark" ? "Dark" : "Light"}, with Increase contrast`);
    await page.emulateMedia({ contrast: "no-preference" });
    assert.deepEqual(await tokens(), usual, `View > Appearance > ${scheme === "dark" ? "Dark" : "Light"}, as usual`);
  }
});

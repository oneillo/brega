// The window's layout (Batch 9, items 1, 3, 4 and 9): the list keeps its
// width and a wider window's room goes to the pane on its right; nothing on
// the list's width is cut off by the pane, at any width or divider place;
// a little more air between rows; and the tabs sit clear of the pane. The
// app runs hidden on a throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { DEFAULT_LIST, MIN_DETAIL } from "../src/renderer/shell/divider.ts";
import { NOTHING_OPEN } from "../src/renderer/shell/shell.ts";
import { addDays, today as todayOf, type Store } from "../src/store/index.ts";
import { launchApp } from "./helpers/window.ts";
import { unwatchedRun } from "./security-window-helpers.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";

const LONG = "Write the long reply to the landlord about the broken boiler, the deposit, the moving dates and the terms of the new lease";

interface Ids {
  bank: number;
  long: number;
  finished: number;
  waiting: number;
  done: number;
}

/** Two-figure counts on the switch, a long title, and a task in each part of Review and in Done. */
function fill(store: Store): Ids {
  const day = todayOf(new Date());
  const bank = store.addTask(YOU, { title: "Call the bank about the new card", due: day }).id;
  const long = store.addTask(YOU, { title: LONG, due: day }).id;
  for (let i = 1; i <= 12; i++) store.addTask(YOU, { title: `Something for tomorrow ${i}`, due: addDays(day, 1) });
  const finished = store.addTask(OWN, { title: "Summarise this week's reading notes", due: day }).id;
  store.finishTask(OWN, finished, "Wrote the summary into the weekly update draft.");
  const { run } = unwatchedRun(store);
  const waiting = store.addTask(run, { title: "Check the new invoices", due: day }).id;
  const done = store.addTask(YOU, { title: "Pay the electricity bill", due: addDays(day, -1) }).id;
  store.finishTask(YOU, done, "Paid online.");
  return { bank, long, finished, waiting, done };
}

async function start(t: Parameters<typeof launchApp>[0], width: number, height = 640) {
  let ids: Ids | null = null;
  const running = await launchApp(t, { prepare: (store) => void (ids = fill(store)) });
  await firstDrawn(running.page);
  await size(running.app, running.page, width, height);
  return { ...running, ids: ids! };
}

async function size(app: ElectronApplication, page: Page, width: number, height = 640) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction((w) => document.body.clientWidth === w, width);
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

async function tab(page: Page, key: "tasks" | "review" | "done") {
  await page.click(`.tab[data-tab='${key}']`);
  await waitForScreen(page, (s) => s.tab === key, key);
}

/** Click the task's row and wait until the details hold it. */
async function open(page: Page, id: number) {
  await page.click(`.row[data-task-id='${id}'] .row-title`);
  await page.waitForFunction((ref) => document.querySelector("#detail-facts dd[data-fact='id']")?.textContent === ref, `T-${id}`);
}

/** Drag the divider to x (as far as it goes). */
async function drag(page: Page, x: number) {
  const box = (await page.locator("#divider").boundingBox())!;
  await page.mouse.move(box.x, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
}

/**
 * Everything on the list's width that doesn't show whole: whatever reaches
 * past the list's edge (under the pane), makes the list scroll sideways, or
 * is cut inside its own box without "…".
 */
const cutOff = (page: Page) =>
  page.evaluate(() => {
    const view = document.getElementById("view")!;
    const box = view.getBoundingClientRect();
    const right = box.left + view.clientWidth;
    const out: string[] = [];
    const name = (el: Element) => `${el.tagName.toLowerCase()}${[...el.classList].map((c) => `.${c}`).join("")} "${(el.textContent ?? "").trim().slice(0, 24)}"`;
    if (view.scrollWidth > view.clientWidth + 1) out.push(`the list scrolls sideways (${view.scrollWidth} in ${view.clientWidth})`);
    for (const el of view.querySelectorAll<HTMLElement>("*")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right > right + 0.5 || r.left < box.left - 0.5) out.push(`${name(el)} reaches ${Math.round(r.right)}, past the list's edge at ${Math.round(right)}`);
      const style = getComputedStyle(el);
      if (style.overflowX !== "visible" && style.textOverflow !== "ellipsis" && el.scrollWidth > el.clientWidth + 1) out.push(`${name(el)} is cut inside its box`);
    }
    return out;
  });

/** The last tab's right edge, and where the pane starts (null with no pane). */
const tabsAndPane = (page: Page) =>
  page.evaluate(() => {
    const last = [...document.querySelectorAll("#tabs .tab")].at(-1)!.getBoundingClientRect();
    const divider = document.getElementById("divider")!;
    return { lastTab: last.right, pane: getComputedStyle(divider).display === "none" ? null : divider.getBoundingClientRect().left };
  });

/** Nothing on the list's width is cut, and the tabs sit clear of the pane. */
async function whole(page: Page, where: string) {
  assert.deepEqual(await cutOff(page), [], `${where}: everything on the list's width shows whole`);
  const { lastTab, pane } = await tabsAndPane(page);
  if (pane !== null) assert.ok(lastTab + 8 <= pane, `${where}: the last tab ends at ${lastTab}, the pane starts at ${pane}`);
}

test("Show deferred, the counts and every row show whole at the list's narrowest, with a task open, in every tab and at both ends of the divider", async (t) => {
  const { app, page, ids } = await start(t, 560);
  await open(page, ids.bank);
  await whole(page, "Tasks, the narrowest window");
  // The long title is cut with "…", and its day still shows.
  const title = await page.evaluate((id) => {
    const el = document.querySelector<HTMLElement>(`.row[data-task-id='${id}'] .row-title`)!;
    return { cut: el.scrollWidth > el.clientWidth, ellipsis: getComputedStyle(el).textOverflow === "ellipsis" };
  }, ids.long);
  assert.deepEqual(title, { cut: true, ellipsis: true }, "a long title ends in …");

  await tab(page, "review");
  await open(page, ids.waiting);
  await whole(page, "Review, the narrowest window");
  await tab(page, "done");
  await open(page, ids.done);
  await whole(page, "Done, the narrowest window");

  // A wider window, the divider at each end.
  await size(app, page, 900);
  await tab(page, "tasks");
  await open(page, ids.bank);
  await drag(page, 0);
  await whole(page, "Tasks, the divider as far left as it goes");
  await drag(page, 900);
  await whole(page, "Tasks, the divider as far right as it goes");
  await drag(page, 0);
  await tab(page, "review");
  await open(page, ids.finished);
  await whole(page, "Review, the divider as far left as it goes");
});

/** The list, the pane and what it shows. */
const layoutNow = (page: Page) =>
  page.evaluate(() => {
    const box = (id: string) => document.getElementById(id)!.getBoundingClientRect();
    const shown = (id: string) => getComputedStyle(document.getElementById(id)!).display !== "none";
    // A row's quiet words: Today's rows show no day since Batch 10 (F-19).
    const day = document.querySelector("#view .row .row-meta");
    return {
      body: Math.round(box("body").width),
      list: Math.round(box("view").width),
      listRight: Math.round(box("view").right),
      divider: shown("divider"),
      detail: shown("detail") ? { left: Math.round(box("detail").left), width: Math.round(box("detail").width) } : null,
      nothingOpen: shown("detail-none") ? document.getElementById("detail-none")!.textContent : null,
      dayRight: day ? Math.round(day.getBoundingClientRect().right) : null,
    };
  });

test("a wide window keeps the list's width: the room goes to the pane, which has one quiet line with no task open", async (t) => {
  const { app, page, ids } = await start(t, 1600, 900);
  let s = await layoutNow(page);
  assert.equal(s.list, DEFAULT_LIST, "the list keeps its width");
  assert.ok(s.dayRight !== null && s.dayRight <= s.listRight, "each day sits at the list's edge, close to its title");
  assert.equal(s.nothingOpen, NOTHING_OPEN);
  assert.equal(s.divider, true);

  // A task opens in the pane, and the list doesn't move.
  await open(page, ids.bank);
  s = await layoutNow(page);
  assert.equal(s.list, DEFAULT_LIST);
  assert.deepEqual(s.detail, { left: DEFAULT_LIST + 1, width: 1600 - DEFAULT_LIST - 1 });
  assert.equal(s.nothingOpen, null);
  // Closed again, the line is back.
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.getElementById("detail")!.hidden);
  assert.equal((await layoutNow(page)).nothingOpen, NOTHING_OPEN);

  // The pane first shows where the list has its width and the pane its least beside it. Short of that, the list is alone.
  const appears = DEFAULT_LIST + 1 + MIN_DETAIL;
  await size(app, page, appears);
  s = await layoutNow(page);
  assert.deepEqual([s.list, s.nothingOpen], [DEFAULT_LIST, NOTHING_OPEN], `the pane shows at ${appears}`);
  await size(app, page, appears - 1);
  s = await layoutNow(page);
  assert.deepEqual([s.list, s.divider, s.nothingOpen, s.detail], [appears - 1, false, null, null], "one pixel narrower, the list has the window");

  // There, a task opens beside the list as before, the details at their least.
  await open(page, ids.bank);
  s = await layoutNow(page);
  assert.deepEqual([s.list, s.detail?.width], [appears - 2 - MIN_DETAIL, MIN_DETAIL]);
});

test("a task from another tab closes when the person changes tabs; one in the new list stays open", async (t) => {
  const { page, ids } = await start(t, 900);
  const openNow = () => page.evaluate(() => (document.getElementById("detail")!.hidden ? null : document.querySelector("#detail-facts dd[data-fact='id']")?.textContent ?? "?"));
  await open(page, ids.bank);
  await tab(page, "done");
  assert.equal(await openNow(), null, "Done doesn't show a task from Tasks");
  assert.equal((await layoutNow(page)).nothingOpen, NOTHING_OPEN);
  await open(page, ids.done);
  await tab(page, "tasks");
  assert.equal(await openNow(), null, "Tasks doesn't show a task from Done");

  // Mine to All: the task is in both, so it stays.
  await open(page, ids.bank);
  await page.click(".whose-option[data-whose='all']");
  await waitForScreen(page, (s) => s.whose === "all", "All");
  assert.equal(await openNow(), `T-${ids.bank}`);
  // A search that finds it keeps it; one that doesn't closes it.
  await page.fill("#tools .search-input", "bank");
  await page.waitForFunction(() => document.getElementById("view")!.dataset.tab === "search");
  assert.equal(await openNow(), `T-${ids.bank}`);
  await page.fill("#tools .search-input", "invoices");
  await page.waitForFunction(() => document.getElementById("detail")!.hidden);
});

/** The space between rows and under headings: each group's row pitch, and the gap from its heading to its first row. */
const spacing = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#view section.group")]
      .filter((group) => group.querySelector(".row"))
      .map((group) => {
        // Review's rows have their buttons on a line of their own (Batch 25, F-14): finished and waiting alike.
        const rows = [...group.querySelectorAll<HTMLElement>(".row:not(.finished-row)")].filter(() => group.dataset.group !== "waiting").map((row) => row.getBoundingClientRect());
        const heading = group.querySelector(".group-name")?.getBoundingClientRect() ?? null;
        const first = group.querySelector(".row")!.getBoundingClientRect();
        return {
          group: group.dataset.group!,
          pitches: rows.slice(1).map((r, i) => Math.round(r.top - rows[i]!.top)),
          heights: rows.map((r) => Math.round(r.height)),
          underHeading: heading ? Math.round(first.top - heading.bottom) : null,
        };
      }),
  );

test("a little more air in the list: the same space between rows, and under each heading, in Tasks, Review and Done, the pane open or not", async (t) => {
  const { page, ids } = await start(t, 900);
  const seen: { where: string; pitch: number; under: number | null }[] = [];
  const look = async (where: string) => {
    for (const g of await spacing(page)) {
      for (const h of g.heights) seen.push({ where: `${where}, ${g.group}`, pitch: h, under: null });
      for (const p of g.pitches) seen.push({ where: `${where}, ${g.group}`, pitch: p, under: null });
      if (g.underHeading !== null) seen.push({ where: `${where}, ${g.group}`, pitch: NaN, under: g.underHeading });
    }
  };
  await look("Tasks");
  await open(page, ids.bank);
  await look("Tasks with a task open");
  await tab(page, "review");
  await look("Review");
  await tab(page, "done");
  await look("Done");
  await open(page, ids.done);
  await look("Done with a task open");

  const pitches = seen.filter((s) => !Number.isNaN(s.pitch));
  const unders = seen.filter((s) => s.under !== null);
  assert.ok(pitches.length >= 10 && unders.length >= 4, "rows and headings were measured");
  // Before Batch 9 a row was 32 pixels and its group's first row sat right under the heading.
  assert.ok(pitches.every((s) => s.pitch > 32), `every row is more than 32 pixels: ${JSON.stringify(pitches.filter((s) => s.pitch <= 32))}`);
  assert.equal(new Set(pitches.map((s) => s.pitch)).size, 1, `one row height everywhere: ${JSON.stringify(pitches)}`);
  assert.ok(unders.every((s) => s.under! > 0), `a gap under every heading: ${JSON.stringify(unders)}`);
  assert.equal(new Set(unders.map((s) => s.under)).size, 1, `the same gap under every heading: ${JSON.stringify(unders)}`);
});

// How fast the window is with many tasks (roadmap Batch 26, Part B). A
// measurement, not a test: ./check never runs it (its name has no .test.ts),
// and it asserts nothing. Run it on the repo's own build, with the Mac quiet:
//
//   export PATH=/opt/homebrew/opt/node@24/bin:$PATH
//   node scripts/build.mjs
//   SPEED_SIZES=40,1000 node tests/speed-measure.ts > "$TMPDIR/speed-run.txt" 2>&1
//
// For each size it builds a throwaway store in SPEED_DIR (default: a
// brega-speed folder in the temp folder), with that many open tasks, 2,000 done or
// dropped ones, and one open task whose trail has 2,000 agent lines of 300
// characters and 40 edits of a 3,000-character note (as Batch 24's), due long
// ago so it is Past due's first row at every size.
// Then, in the hidden window (one at a time), with stand-ins for rex and
// claude and a connector for the agent's change, it times each thing below
// SPEED_RUNS times (default 5) and takes the median:
//
//   open      start to the first list drawn (and the same with no tasks at all)
//   redraw    the same list asked for again (a click on Mine while on Mine)
//   tick      a row's box ticked: to the list drawn again with the tick (first),
//             and to the list drawn without the row (gone; its moment is 500 ms)
//   agent     another task's title changed through the connector: from its answer
//             to the row drawn with it (whole), and from the window being told (work)
//   agentLine (with the long trail open) a line added to its trail, told to drawn
//   search    "task" typed (it matches every task: the 200 a search shows, the most)
//             to the results drawn; the 150 ms pause after typing included
//   drag      a row dropped above the one before it, same day: the drop to the list drawn
//   view/detail  the window's own calls for the list and for the open task, alone
//
// then again with the long-trail task open, and the time to open it. In the
// page, "dom" is when the change is in the page, "frame" the frame after it.
// It counts what each redraw draws (rows, trail lines, lists built), and reads
// the largest program's memory. Then the main side alone, in this program, on
// the same file: building the list (buildView) and reading the open task, each
// with how many queries it runs.
//
// It writes results-<sizes>.json in SPEED_DIR and prints a table. Everything it
// makes is removed as it ends, but SPEED_DIR itself and its results. SPEED_PROFILE=1
// adds CPU profiles of the page. The method and the numbers before Batch 26's
// changes are in review/batch-26/speed.md.
import "./long-run-clock.ts";
import test, { type TestContext } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { StatementSync } from "node:sqlite";
import type { ElectronApplication, Page } from "playwright-core";
import { buildView } from "../src/main/views.ts";
import { detailLinks } from "../src/main/links.ts";
import { listAgents } from "../src/launch/agents.ts";
import { addDays, databaseFile, openStore, today, type Store, type TaskId } from "../src/store/index.ts";
import { buildBigStore, fileBytes } from "./long-run-size.ts";
import { connect, TEST_AGENTS, YOU } from "./helpers/connector-client.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { removeQuietly } from "./helpers/scratch.ts";
import { launchApp } from "./helpers/window.ts";
import { firstDrawn } from "./window-lists-screen.ts";

const DIR = process.env.SPEED_DIR ?? join(tmpdir(), "brega-speed");
const SIZES = (process.env.SPEED_SIZES ?? "40,1000").split(",").map(Number);
const RUNS = Number(process.env.SPEED_RUNS ?? 5);
/** A program past this stops the size (roadmap: 1.5 GB). */
const STOP_BYTES = 1.5 * 1024 ** 3;
const HISTORY = 2000;
const NOTE_EDITS = 40;

const median = (xs: number[]) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const r1 = (x: number) => Math.round(x * 10) / 10;

/** One version of Batch 24's note: 3,000 characters, over several lines. */
const version = (n: number) => `Version ${n} of the packing list.\n` + "Pack the charger, the passport and the plug adapter.\n".repeat(80).slice(0, 3_000 - `Version ${n} of the packing list.\n`.length);

// Counting queries: every statement run, in this program (the main side alone).
let queries = 0;
for (const name of ["all", "get", "run", "iterate"] as const) {
  const proto = StatementSync.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  const real = proto[name]!;
  proto[name] = function (this: unknown, ...args: unknown[]) {
    queries++;
    return real.apply(this, args);
  };
}

/** Time `fn` `n` times in this program: the median ms and the queries one call runs. */
function timeMain(n: number, fn: () => unknown): { ms: number; queries: number } {
  fn(); // warm
  const times: number[] = [];
  let q = 0;
  for (let i = 0; i < n; i++) {
    const before = queries;
    const began = performance.now();
    fn();
    times.push(performance.now() - began);
    q = queries - before;
  }
  return { ms: r1(median(times)), queries: q };
}

/** The largest program's memory now and at its peak, and all of the app's together, in MB. */
async function memory(app: ElectronApplication): Promise<{ largestMb: number; peakMb: number; sumMb: number }> {
  const m = await app.evaluate(({ app }) => app.getAppMetrics().map((p) => ({ now: p.memory.workingSetSize, peak: p.memory.peakWorkingSetSize })));
  const mb = (kb: number) => Math.round(kb / 1024);
  return { largestMb: mb(Math.max(...m.map((p) => p.now))), peakMb: mb(Math.max(...m.map((p) => p.peak))), sumMb: mb(m.reduce((s, p) => s + p.now, 0)) };
}

// The page's side -------------------------------------------------------------

/**
 * Put the page's stopwatch in: it watches what is added to the page (rows,
 * trail lines, lists built) and when the window is told of another program's
 * change. Only reads: it changes nothing the app draws.
 */
const installWatch = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { speed: any };
    const s: any = { t0: 0, rows: 0, trail: 0, lists: 0, details: 0, told: 0, waiters: [] as (() => void)[] };
    const count = (n: Node, sel: string) => (n instanceof Element ? (n.matches(sel) ? 1 : 0) + n.querySelectorAll(sel).length : 0);
    new MutationObserver((records) => {
      for (const r of records) {
        if ((r.target as Element).id === "view") s.lists++;
        if ((r.target as Element).id === "detail-trail") s.details++;
        for (const n of r.addedNodes) {
          s.rows += count(n, ".row");
          s.trail += count(n, ".trail-line");
        }
      }
      for (const fn of s.waiters.splice(0)) fn();
    }).observe(document.body, { childList: true, subtree: true });
    window.tasks.onChanged(() => (s.told = Date.now()));
    s.begin = () => {
      s.rows = s.trail = s.lists = s.details = 0;
      s.t0 = performance.now();
    };
    /** Wait for `done()` to hold after a change to the page: when (dom), and the frame after (frame). */
    s.until = (done: () => boolean, ms = 20_000) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("speed: waited too long")), ms);
        const check = () => {
          if (!done()) return void s.waiters.push(check);
          clearTimeout(timer);
          const dom = performance.now() - s.t0;
          const at = { rows: s.rows, trail: s.trail, lists: s.lists, epoch: Date.now() };
          requestAnimationFrame(() => setTimeout(() => resolve({ dom, frame: performance.now() - s.t0, ...at })));
        };
        check();
      });
    w.speed = s;
  });

interface Took {
  dom: number;
  frame: number;
  rows: number;
  trail: number;
  lists: number;
  epoch: number;
}

/** A plain redraw: the same list asked for again. */
const redraw = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).speed;
    const lists = () => s.lists;
    s.begin();
    (document.querySelector(".whose-option[data-whose='mine']") as HTMLElement).click();
    return s.until(() => lists() > 0) as Promise<Took>;
  });

/** Tick the first row of Past due: the list drawn with the tick, then without the row. */
const tick = (page: Page, skip: number) =>
  page.evaluate(async (skip) => {
    const s = (window as any).speed;
    const row = [...document.querySelectorAll<HTMLElement>("section.group[data-group='past_due'] .row")].find((r) => Number(r.dataset.taskId) !== skip)!;
    const id = row.dataset.taskId;
    s.begin();
    row.querySelector<HTMLInputElement>(".row-done")!.click();
    const first = (await s.until(() => s.lists > 0)) as Took;
    const gone = (await s.until(() => !document.querySelector(`.row[data-task-id='${id}']`))) as Took;
    return { first, gone, id: Number(id) };
  }, skip);

/** Type a word in Search: to its results drawn. Then back to the list. */
const search = (page: Page, word: string) =>
  page.evaluate(async (word) => {
    const s = (window as any).speed;
    const box = document.querySelector<HTMLInputElement>(".search-input")!;
    box.focus();
    box.value = word;
    s.begin();
    box.dispatchEvent(new Event("input", { bubbles: true }));
    const took = (await s.until(() => (document.getElementById("view") as HTMLElement).dataset.tab === "search" && s.lists > 0)) as Took;
    const found = document.querySelectorAll("#view .row").length;
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await s.until(() => (document.getElementById("view") as HTMLElement).dataset.tab === "tasks");
    return { ...took, found };
  }, word);

/**
 * Drop a row above the one before it, as the page's own drag events do: two
 * rows side by side in the same day, in Today or else Past due, neither of
 * them `skip`. The drop to the list drawn in the new order.
 */
const drag = (page: Page, skip: number) =>
  page.evaluate(async (skip) => {
    const s = (window as any).speed;
    const dayOf = (r: HTMLElement) => r.querySelector("time.row-due")?.getAttribute("datetime") ?? "today";
    let pair: [HTMLElement, HTMLElement] | null = null;
    for (const key of ["today", "past_due"]) {
      const rows = [...document.querySelectorAll<HTMLElement>(`section.group[data-group='${key}'] .row`)];
      for (let i = 1; i < rows.length && !pair; i++) {
        const [a, b] = [rows[i - 1]!, rows[i]!];
        if (Number(a.dataset.taskId) !== skip && Number(b.dataset.taskId) !== skip && dayOf(a) === dayOf(b)) pair = [a, b];
      }
      if (pair) break;
    }
    if (!pair) throw new Error("speed: no two rows of one day to drag");
    const [first, second] = pair;
    const data = new DataTransfer();
    second.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: data }));
    const box = first.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, dataTransfer: data, clientX: box.left + 10, clientY: box.top + 1 };
    const over = new DragEvent("dragover", at);
    first.dispatchEvent(over);
    if (!over.defaultPrevented) throw new Error("speed: the window wouldn't take the drop");
    s.begin();
    first.dispatchEvent(new DragEvent("drop", at));
    second.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: data }));
    const id = second.dataset.taskId;
    const firstId = first.dataset.taskId;
    return (await s.until(() => {
      const now = [...document.querySelectorAll<HTMLElement>("#view .row")].map((r) => r.dataset.taskId);
      return now.indexOf(id) >= 0 && now.indexOf(id) === now.indexOf(firstId) - 1;
    })) as Took;
  }, skip);

/** The window's own call for the list, or for the open task, alone: the main side and the trip there and back. */
const call = (page: Page, what: "view" | "detail", id: number | null) =>
  page.evaluate(
    async ({ what, id }) => {
      const t0 = performance.now();
      const answer = what === "view" ? await window.tasks.view({ tab: "tasks", whose: "mine", showDeferred: false }, true) : await window.tasks.detail(id!);
      const ms = performance.now() - t0;
      return { ms, bytes: JSON.stringify(answer).length };
    },
    { what, id },
  );

/** Open a task by its row: to its trail drawn whole. */
const openTask = (page: Page, id: number, lines: number) =>
  page.evaluate(
    ({ id, lines }) => {
      const s = (window as any).speed;
      s.begin();
      document.querySelector<HTMLElement>(`.row[data-task-id='${id}'] .row-title`)!.click();
      return s.until(() => document.querySelectorAll("#detail-trail .trail-line").length === lines) as Promise<Took>;
    },
    { id, lines },
  );

const closeTask = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).speed;
    s.begin();
    document.querySelector<HTMLElement>("#view")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    return s.until(() => (document.getElementById("detail") as HTMLElement).hidden) as Promise<Took>;
  });

/**
 * A CPU profile of the page over five runs of `act`: the functions it spent
 * the most time in, by their own time, in ms. Layout and style show as the
 * page's own "(program)" time or under the function that asked for them.
 */
async function profile(page: Page, act: () => Promise<unknown>): Promise<{ fn: string; ms: number }[]> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 100 });
  await cdp.send("Profiler.start");
  for (let i = 0; i < 5; i++) {
    await act();
    await sleep(100);
  }
  const { profile } = await cdp.send("Profiler.stop");
  await cdp.detach();
  const self = new Map<string, number>();
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const dt = profile.timeDeltas ?? [];
  (profile.samples ?? []).forEach((id, i) => {
    const n = byId.get(id)!;
    const f = n.callFrame;
    const key = `${f.functionName || "(anonymous)"} ${f.url.split("/").pop()}:${f.lineNumber + 1}`;
    self.set(key, (self.get(key) ?? 0) + (dt[i] ?? 0) / 1000);
  });
  return [...self].filter(([k]) => !k.startsWith("(idle)")).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([fn, ms]) => ({ fn, ms: r1(ms / 5) }));
}

// One size ----------------------------------------------------------------------

type Series = Record<string, number[]>;
const add = (series: Series, key: string, value: number) => (series[key] ??= []).push(value);

async function measureSize(t: TestContext, open: number, results: Record<string, unknown>[]): Promise<void> {
  const began = performance.now();
  const folder = join(DIR, `open-${open}`);
  removeQuietly(folder);
  mkdirSync(folder, { recursive: true });
  t.after(() => removeQuietly(folder));
  const big = buildBigStore(folder, { tasks: HISTORY + open, open: open - 1, trailLines: 2000, lineLength: 300 });
  const setup = openStore(databaseFile(folder));
  for (let n = 1; n <= NOTE_EDITS; n++) setup.updateTask(YOU, big.longTrail, { notes: version(n) });
  // Due long ago, so it is the first row of Past due at every size: past 1,000
  // open tasks the window's list holds only the first 1,000 in list order.
  setup.updateTask(YOU, big.longTrail, { due: addDays(today(new Date()), -400) });
  const trailLines = setup.trail(YOU, big.longTrail).length;
  setup.close();
  const s = standIns(t);
  const env = s.env();
  const series: Series = {};
  const mem: Record<string, unknown> = {};
  const counts: Record<string, unknown> = {};
  let stopped: string | null = null;
  const profiles: Record<string, unknown> = {};

  // The window's open time, a fresh launch each run.
  let running: Awaited<ReturnType<typeof launchApp>> | null = null;
  for (let i = 0; i < RUNS; i++) {
    const t0 = performance.now();
    running = await launchApp(t, { folder, env });
    await firstDrawn(running.page);
    add(series, "open", performance.now() - t0);
    if (i < RUNS - 1) await running.app.close();
  }
  const { app, page } = running!;
  mem.afterOpen = await memory(app);
  if ((mem.afterOpen as { peakMb: number }).peakMb * 1024 ** 2 > STOP_BYTES) stopped = "past 1.5 GB after opening";
  await installWatch(page);
  await sleep(300);

  const agent = await connect(t, folder);
  /** Change a row's title through the connector: from its answer, and from the window being told, to the row drawn with it. */
  const agentChange = async (id: number, title: string) => {
    await page.evaluate(
      ({ id, title }) => {
        const s = (window as any).speed;
        s.begin();
        s.pending = s.until(() => document.querySelector(`.row[data-task-id='${id}'] .row-title`)?.textContent === title);
      },
      { id, title },
    );
    const answered = await agent.call("change_task", { id, title });
    if (answered.isError) throw new Error(answered.text);
    const at = Date.now();
    const took = (await page.evaluate(() => (window as any).speed.pending)) as Took;
    const told = (await page.evaluate(() => (window as any).speed.told)) as number;
    return { whole: took.epoch - at, work: took.epoch - told, ...took };
  };

  const phase = async (label: string, opened: number | null) => {
    for (let i = 0; i < RUNS && !stopped; i++) {
      const v = await call(page, "view", null);
      add(series, `${label}.call.view`, v.ms);
      counts[`${label}.viewBytes`] = v.bytes;
      if (opened !== null) {
        const d = await call(page, "detail", opened);
        add(series, `${label}.call.detail`, d.ms);
        counts[`${label}.detailBytes`] = d.bytes;
      }
    }
    for (let i = 0; i < RUNS && !stopped; i++) {
      const r = await redraw(page);
      add(series, `${label}.redraw.dom`, r.dom);
      add(series, `${label}.redraw.frame`, r.frame);
      counts[`${label}.redraw`] = { rows: r.rows, trail: r.trail, lists: r.lists };
      await sleep(150);
    }
    for (let i = 0; i < RUNS && !stopped; i++) {
      const k = await tick(page, big.longTrail);
      add(series, `${label}.tick.first`, k.first.dom);
      add(series, `${label}.tick.firstFrame`, k.first.frame);
      add(series, `${label}.tick.gone`, k.gone.dom);
      counts[`${label}.tick`] = { rows: k.gone.rows, trail: k.gone.trail, lists: k.gone.lists };
      // Brought back by another program, so every run ticks from the same list.
      running!.store.restoreTask(YOU, k.id as TaskId);
      await page.waitForSelector(`.row[data-task-id='${k.id}']`, { state: "attached" });
      await sleep(300);
    }
    for (let i = 0; i < RUNS && !stopped; i++) {
      // A task other than the open one: an agent's change elsewhere.
      const id = await page.evaluate(
        (skip) => Number([...document.querySelectorAll<HTMLElement>("section.group[data-group='today'] .row, section.group[data-group='past_due'] .row")].filter((r) => Number(r.dataset.taskId) !== skip)[1]?.dataset.taskId),
        big.longTrail,
      );
      const a = await agentChange(id, `Changed by an agent, ${label} ${i}`);
      add(series, `${label}.agent.whole`, a.whole);
      add(series, `${label}.agent.work`, a.work);
      counts[`${label}.agent`] = { rows: a.rows, trail: a.trail, lists: a.lists };
      await sleep(300);
    }
    // An agent writing a line on the open task's own trail.
    for (let i = 0; opened !== null && i < RUNS && !stopped; i++) {
      const before = await page.evaluate(() => document.querySelectorAll("#detail-trail .trail-line").length);
      await page.evaluate((n) => {
        const s = (window as any).speed;
        s.begin();
        s.pending = s.until(() => document.querySelectorAll("#detail-trail .trail-line").length === n);
      }, before + 1);
      const answered = await agent.call("add_trail_line", { id: opened, text: `One more step, ${i}.` });
      if (answered.isError) throw new Error(answered.text);
      const took = (await page.evaluate(() => (window as any).speed.pending)) as Took;
      const told = (await page.evaluate(() => (window as any).speed.told)) as number;
      add(series, `${label}.agentLine.work`, took.epoch - told);
      counts[`${label}.agentLine`] = { rows: took.rows, trail: took.trail, lists: took.lists };
      await sleep(300);
    }
    if (opened !== null && process.env.SPEED_PROFILE === "1") profiles[label] = await profile(page, () => redraw(page));
    for (let i = 0; i < RUNS && !stopped; i++) {
      const f = await search(page, "task");
      add(series, `${label}.search.dom`, f.dom);
      add(series, `${label}.search.frame`, f.frame);
      counts[`${label}.search`] = { found: f.found, rows: f.rows, trail: f.trail, lists: f.lists };
      await sleep(300);
    }
    for (let i = 0; i < RUNS && !stopped; i++) {
      const g = await drag(page, big.longTrail);
      add(series, `${label}.drag.dom`, g.dom);
      add(series, `${label}.drag.frame`, g.frame);
      counts[`${label}.drag`] = { rows: g.rows, trail: g.trail, lists: g.lists };
      await sleep(300);
    }
    mem[label] = await memory(app);
    if ((mem[label] as { peakMb: number }).peakMb * 1024 ** 2 > STOP_BYTES) stopped = `past 1.5 GB in ${label}`;
  };

  await phase("list", null);

  // The long trail: opened, then everything again with it open.
  for (let i = 0; i < RUNS && !stopped; i++) {
    const o = await openTask(page, big.longTrail, trailLines);
    add(series, "longTrail.open.dom", o.dom);
    add(series, "longTrail.open.frame", o.frame);
    if (i < RUNS - 1) await closeTask(page);
    await sleep(300);
  }
  if (process.env.SPEED_PROFILE === "1") {
    profiles.longTrailOpen = await profile(page, async () => {
      await closeTask(page);
      await openTask(page, big.longTrail, trailLines);
    });
  }
  await phase("trailOpen", big.longTrail);
  await agent.close();
  await app.close();

  // An empty store, for comparison: Electron's own start.
  const empty = join(DIR, `empty-${open}`);
  mkdirSync(empty, { recursive: true });
  t.after(() => removeQuietly(empty));
  for (let i = 0; i < RUNS; i++) {
    const t0 = performance.now();
    const e = await launchApp(t, { folder: empty, env });
    await firstDrawn(e.page);
    add(series, "openEmpty", performance.now() - t0);
    await e.app.close();
  }

  // The main side alone, on the same file.
  const store: Store = openStore(databaseFile(folder));
  const mine = { tab: "tasks", whose: "mine", showDeferred: false } as const;
  const now = new Date();
  const main: Record<string, unknown> = {
    viewMine: timeMain(RUNS, () => buildView(store, YOU, mine, now)),
    viewAll: timeMain(RUNS, () => buildView(store, YOU, { ...mine, whose: "all" }, now)),
    viewSearch: timeMain(RUNS, () => buildView(store, YOU, { search: "task" }, now)),
    viewReview: timeMain(RUNS, () => buildView(store, YOU, { tab: "review" }, now)),
    viewDone: timeMain(RUNS, () => buildView(store, YOU, { tab: "done" }, now)),
    // buildView's parts for the Tasks tab, one at a time.
    partOpen: timeMain(RUNS, () => store.listTasks(YOU, { status: ["open", "in_progress"], deferred: true, waiting: false, order: "list", limit: 1000 })),
    partWaiting: timeMain(RUNS, () => store.listTasks(YOU, { status: ["open", "in_progress"], deferred: true, waiting: true, limit: 1000 })),
    partCount: timeMain(RUNS, () => store.countTasks(YOU, { status: ["open", "in_progress"], deferred: false, waiting: false })),
    partHandedBack: timeMain(RUNS, () => store.handedBack(YOU)),
    partSessions: timeMain(RUNS, () => store.sessions(YOU, { live: true, limit: 1000 })),
    viewRows: buildView(store, YOU, mine, now).groups.reduce((n, g) => n + g.rows.length, 0),
    viewBytes: JSON.stringify(buildView(store, YOU, mine, now)).length,
    getTask: timeMain(RUNS, () => store.getTask(YOU, big.longTrail as TaskId)),
    trail: timeMain(RUNS, () => store.trail(YOU, big.longTrail as TaskId)),
    sessions: timeMain(RUNS, () => store.sessions(YOU, { taskId: big.longTrail as TaskId, limit: 1 })),
    agents: timeMain(RUNS, () => listAgents(TEST_AGENTS)),
    links: timeMain(RUNS, () => detailLinks(store.getTask(YOU, big.longTrail as TaskId), store.trail(YOU, big.longTrail as TaskId))),
  };
  store.close();

  const medians = Object.fromEntries(Object.entries(series).map(([k, v]) => [k, { median: r1(median(v)), runs: v.length, all: v.map(r1) }]));
  results.push({
    open,
    tasks: HISTORY + open,
    trailLines,
    fileMb: r1(fileBytes(folder) / 1024 ** 2),
    minutes: r1((performance.now() - began) / 60_000),
    stopped,
    medians,
    counts,
    memory: mem,
    main,
    profiles,
  });
}

test("speed", { timeout: 60 * 60_000 }, async (t) => {
  mkdirSync(DIR, { recursive: true });
  const results: Record<string, unknown>[] = [];
  for (const size of SIZES) {
    await t.test(`${size} open tasks`, { timeout: 30 * 60_000 }, (tt) => measureSize(tt, size, results));
  }
  writeFileSync(join(DIR, `results-${SIZES.join("-")}.json`), JSON.stringify(results, null, 2));
  for (const r of results as any[]) {
    console.log(`\n${r.open} open, ${r.tasks} tasks, trail ${r.trailLines} lines, file ${r.fileMb} MB, ${r.minutes} min${r.stopped ? `, STOPPED: ${r.stopped}` : ""}`);
    for (const [k, v] of Object.entries(r.medians as Record<string, { median: number; runs: number }>)) console.log(`  ${k.padEnd(28)} ${String(v.median).padStart(8)} ms  (${v.runs} runs)`);
    console.log(`  memory ${JSON.stringify(r.memory)}`);
    console.log(`  counts ${JSON.stringify(r.counts)}`);
    console.log(`  main ${JSON.stringify(r.main)}`);
    for (const [k, v] of Object.entries(r.profiles ?? {})) console.log(`  profile ${k} (each run): ${JSON.stringify(v)}`);
  }
});

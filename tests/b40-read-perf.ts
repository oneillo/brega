// Speed and memory numbers for Batch 40's review (review/batch-40/reader.md).
// Not a test, and not run by ./check: run it by hand after a build, one size
// per run, smallest first, and never in a loop over sizes.
//
//   node scripts/build.mjs
//   B40_TASKS=200 B40_DATA=<an empty throwaway folder> /usr/bin/time -l node tests/b40-read-perf.ts
//
// It builds a made-up list in B40_DATA (never the person's tasks), then times
// the command line, the connector and the real app's hidden window on it, and
// prints one line per number. The folder is removed at the end.
import test from "node:test";
import { mkdirSync, statSync, existsSync } from "node:fs";
import { addDays, databaseFile, openStore, today as todayOf, type Actor } from "../src/store/index.ts";
import { connect } from "./helpers/connector-client.ts";
import { tasks as cli } from "./helpers/cli-run.ts";
import { removeQuietly, scratchFolder } from "./helpers/scratch.ts";
import { setLimit } from "./helpers/time-limit.ts";
import { launchApp } from "./helpers/window.ts";
import { firstDrawn } from "./window-lists-screen.ts";

setLimit(20 * 60);

const N = Number(process.env.B40_TASKS ?? 200);
const TRAIL = Number(process.env.B40_TRAIL ?? 20);
const LONG = Number(process.env.B40_LONG ?? 2000);
const DATA = process.env.B40_DATA;
const YOU: Actor = { kind: "you", via: "window" };
const OWN: Actor = { kind: "own session", via: "connector" };

const say = (line: string) => console.log(`B40 ${N}: ${line}`);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const ms = (n: number) => `${Math.round(n)} ms`;
const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;
const line = (i: number) => `Step ${i + 1}: read the next part of the notes, checked it against what was there, and wrote down what changed and why. `.repeat(2).slice(0, 200).trim();

/** N tasks, six in ten open (four in ten of those due today), each with TRAIL lines of 200 characters; one more with LONG lines. */
function build(folder: string): { long: number; open: number; firstToday: number } {
  const began = performance.now();
  const store = openStore(databaseFile(folder));
  try {
    const today = todayOf(new Date());
    const open = Math.floor(N * 0.6);
    let firstToday = 0;
    for (let i = 0; i < N; i++) {
      const r = i % 10;
      const isOpen = i < open;
      const due = !isOpen ? addDays(today, -(i % 30) - 1) : r < 4 ? today : r < 6 ? addDays(today, -(i % 9) - 1) : r < 8 ? addDays(today, 2 + (i % 40)) : r < 9 ? null : addDays(today, 1);
      const task = store.addTask(YOU, {
        title: `${["Call", "Email", "Buy", "Fix", "Read", "Plan"][i % 6]} ${["the bank about the card", "the dentist for a slot", "a gift for the party", "the gutters before rain"][i % 4]} (${i + 1})`,
        notes: i % 3 === 0 ? "Notes on what to do, who to ask, and where the papers are. ".repeat(3) : "",
        due,
      });
      if (isOpen && r === 0 && firstToday === 0) firstToday = task.id;
      for (let k = 0; k < TRAIL; k++) store.addTrailLine(OWN, task.id, line(k));
      if (!isOpen) store.finishTask(YOU, task.id, "Done, and written up in the notes.");
    }
    const long = store.addTask(YOU, { title: "The task with the long trail", notes: "An agent has been at this for months.", due: today });
    for (let k = 0; k < LONG; k++) store.addTrailLine(OWN, long.id, line(k));
    say(`built ${N} tasks (${open} open) with ${TRAIL} trail lines each, and one with ${LONG}, in ${ms(performance.now() - began)}`);
    return { long: long.id, open, firstToday };
  } finally {
    store.close();
  }
}

const size = (path: string) => (existsSync(path) ? statSync(path).size : 0);

test("numbers", async (t) => {
  if (!DATA) throw new Error("Set B40_DATA to an empty throwaway folder.");
  mkdirSync(DATA, { recursive: true });
  t.after(() => removeQuietly(DATA));
  const made = build(DATA);
  const file = databaseFile(DATA);
  say(`the tasks file: ${mb(size(file) + size(`${file}-wal`))}`);

  // The command line, as bin/tasks runs it from src/ (the installed one runs a bundle on the app's runtime).
  const timeCli = (args: string[], runs = 5) => {
    const took: number[] = [];
    let bytes = 0;
    for (let i = 0; i < runs; i++) {
      const began = performance.now();
      const ran = cli(DATA, args);
      took.push(performance.now() - began);
      bytes = Buffer.byteLength(ran.out);
      if (ran.code === 2) throw new Error(`tasks ${args.join(" ")}: ${ran.err}`);
    }
    say(`tasks ${args.join(" ")}: ${ms(median(took))} (median of ${runs}), prints ${(bytes / 1024).toFixed(0)} KB`);
  };
  timeCli(["help"]);
  timeCli(["list"]);
  timeCli(["list", "--json"]);
  timeCli(["list", "--all"]);
  timeCli(["list", "--search", "bank"]);
  timeCli(["show", String(made.firstToday)]);
  timeCli(["show", String(made.long)]);
  timeCli(["handoffs-due"]);
  timeCli(["add", "Made by the timing run"], 3);

  // The connector, as a session starts it.
  {
    const began = performance.now();
    const connector = await connect(t, DATA);
    say(`connector: start to the handshake's answer ${ms(performance.now() - began)}`);
    const timeCall = async (name: string, args: unknown, runs = 5) => {
      const took: number[] = [];
      let bytes = 0;
      for (let i = 0; i < runs; i++) {
        const at = performance.now();
        const result = await connector.call(name, args);
        took.push(performance.now() - at);
        bytes = Buffer.byteLength(result.text);
        if (result.isError) throw new Error(`${name}: ${result.text}`);
      }
      say(`connector ${name} ${JSON.stringify(args)}: ${ms(median(took))} (median of ${runs}), ${(bytes / 1024).toFixed(0)} KB`);
    };
    await timeCall("list_tasks", {});
    await timeCall("list_tasks", { limit: 500 });
    await timeCall("list_tasks", { search: "bank" }).catch((e) => say(`connector list_tasks search: ${(e as Error).message.slice(0, 120)}`));
    await timeCall("read_task", { id: made.firstToday });
    await timeCall("read_task", { id: made.long });
    await timeCall("add_trail_line", { id: made.firstToday, text: "A line from the timing run." }).catch((e) => say(`connector add_trail_line: ${(e as Error).message.slice(0, 160)}`));
    await timeCall("add_task", { title: "Made by the timing run, through the connector" }, 3);
    await connector.close();
  }

  // The window: an empty list first, for what the app costs with nothing in it.
  {
    const began = performance.now();
    const { page, app } = await launchApp(t, { folder: scratchFolder(t) });
    await page.waitForSelector("#view .view-empty, #view section.group", { state: "attached" });
    say(`window, empty list: launch to first drawing ${ms(performance.now() - began)}`);
    await app.close();
  }
  const launches: number[] = [];
  for (let i = 0; i < 2; i++) {
    const began = performance.now();
    const { page, app } = await launchApp(t, { folder: DATA });
    await firstDrawn(page);
    await page.waitForSelector("#view .row", { state: "attached" });
    launches.push(performance.now() - began);
    await app.close();
  }
  say(`window: launch to first rows ${launches.map(ms).join(", ")}`);

  const began = performance.now();
  const { page, app, store } = await launchApp(t, { folder: DATA });
  await firstDrawn(page);
  await page.waitForSelector("#view .row", { state: "attached" });
  say(`window: launch to first rows ${ms(performance.now() - began)} (the one measured below)`);
  const memory = async (when: string) => {
    const metrics = await app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ type: m.type, kb: m.memory.workingSetSize, peak: m.memory.peakWorkingSetSize, own: m.memory.privateBytes ?? 0 })));
    const total = metrics.reduce((sum, m) => sum + m.kb, 0);
    const own = metrics.reduce((sum, m) => sum + m.own, 0);
    say(`memory ${when}: ${(total / 1024).toFixed(0)} MB in ${metrics.length} processes, ${(own / 1024).toFixed(0)} MB of it their own (${metrics.map((m) => `${m.type} ${(m.kb / 1024).toFixed(0)}, own ${(m.own / 1024).toFixed(0)}, peak ${(m.peak / 1024).toFixed(0)}`).join("; ")})`);
  };
  await memory("after launch");

  // Stalls of the page's own thread over 50 ms, and when the list was last drawn.
  await page.evaluate(() => {
    const w = window as unknown as { b40: { long: number[]; drawn: number } };
    w.b40 = { long: [], drawn: 0 };
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) w.b40.long.push(Math.round(entry.duration));
    }).observe({ type: "longtask", buffered: true });
    new MutationObserver(() => (w.b40.drawn = performance.now())).observe(document.getElementById("view")!, { childList: true, subtree: true });
  });
  const stalls = async (what: string) => {
    const long = await page.evaluate(() => {
      const w = window as unknown as { b40: { long: number[] } };
      const got = w.b40.long;
      w.b40.long = [];
      return got;
    });
    say(`stalls over 50 ms during ${what}: ${long.length === 0 ? "none" : long.join(", ") + " ms"}`);
  };
  const timed = async (what: string, act: () => Promise<unknown>, until: () => Promise<unknown>) => {
    const at = performance.now();
    await act();
    await until();
    say(`${what}: ${ms(performance.now() - at)}`);
    await stalls(what);
  };
  const rows = () => page.evaluate(() => document.querySelectorAll("#view .row").length);

  // Open Today whole ("N more").
  if (await page.$(".group[data-group='today'] .group-more")) {
    await timed(
      "Today's N more (the whole group drawn)",
      () => page.click(".group[data-group='today'] .group-more"),
      () => page.waitForSelector(".group[data-group='today'] .group-fewer, .group[data-group='today'] .group-not-held", { state: "attached" }),
    );
  }
  say(`rows on screen with Today whole: ${await rows()}`);
  // The last row Today shows: past a thousand open tasks the window holds only part of a group.
  made.firstToday = await page.evaluate(() => Number([...document.querySelectorAll<HTMLElement>(".group[data-group='today'] .row")].at(-1)?.dataset.taskId));

  // Open a task, then the next ones with the arrow keys.
  await timed(
    "open a task (click to its details)",
    () => page.click(`.row[data-task-id='${made.firstToday}'] .row-title`),
    () => page.waitForFunction((ref) => document.querySelector("#detail-facts dd[data-fact='id']")?.textContent === ref, `T-${made.firstToday}`),
  );
  {
    const took: number[] = [];
    for (let i = 0; i < 10; i++) {
      const before = await page.evaluate(() => document.querySelector("#detail-facts dd[data-fact='id']")?.textContent ?? "");
      const at = performance.now();
      await page.keyboard.press("ArrowUp");
      await page.waitForFunction((was) => (document.querySelector("#detail-facts dd[data-fact='id']")?.textContent ?? "") !== was, before, { timeout: 5_000 }).catch(() => undefined);
      took.push(performance.now() - at);
    }
    say(`Up Arrow to the task above and its details, ten times (the first task made is last in Today): median ${ms(median(took))}, slowest ${ms(Math.max(...took))}`);
    await stalls("ten Up Arrows");
  }

  // Tick one task done with Today whole: the list is drawn again.
  {
    const id = await page.evaluate(() => Number([...document.querySelectorAll<HTMLElement>(".group[data-group='today'] .row")].at(-2)?.dataset.taskId));
    await timed(
      "tick a task done with Today whole",
      () => page.click(`.row[data-task-id='${id}'] .row-done`),
      () => page.waitForFunction((n) => !document.querySelector(`.group[data-group='today'] .row[data-task-id='${n}']`), id),
    );
  }

  // A change from another program (an agent adds a task) to its row on screen.
  {
    const at = performance.now();
    const added = store.addTask(OWN, { title: "Added by an agent during the timing run", due: todayOf(new Date()) });
    await page.waitForSelector(`.row[data-task-id='${added.id}']`, { state: "attached", timeout: 10_000 }).catch(() => undefined);
    say(`an agent's new task to its row on screen: ${ms(performance.now() - at)}`);
    await stalls("an agent's new task");
  }

  // The long trail.
  await timed(
    `open the task with ${LONG} trail lines`,
    async () => {
      await page.fill(".search-input", `T-${made.long}`);
      await page.waitForSelector(`.group[data-group='found'] .row[data-task-id='${made.long}']`, { state: "attached" });
      await page.click(`.row[data-task-id='${made.long}'] .row-title`);
    },
    () => page.waitForFunction((n) => document.querySelectorAll("#detail-trail .trail-line").length >= n, LONG, { timeout: 30_000 }).catch(() => undefined),
  );
  say(`trail lines drawn: ${await page.evaluate(() => document.querySelectorAll("#detail-trail .trail-line").length)}`);
  await memory("with the long trail open");
  // With it open, a line added by its agent.
  {
    const at = performance.now();
    store.addTrailLine(OWN, made.long, "One more step, just now.");
    await page.waitForFunction((n) => document.querySelectorAll("#detail-trail .trail-line").length >= n, LONG + 2, { timeout: 10_000 }).catch(() => undefined);
    say(`a new trail line to the screen, long trail open: ${ms(performance.now() - at)}`);
    await stalls("a new trail line");
  }


  // Does the page's memory come back? The long trail and another task, opened in turn.
  {
    const tab = async () => (await app.evaluate(({ app }) => app.getAppMetrics().filter((m) => m.type === "Tab").map((m) => m.memory.workingSetSize)))[0]! / 1024;
    const before = await tab();
    const marks: string[] = [];
    for (let i = 1; i <= 20; i++) {
      await page.fill(".search-input", i % 2 === 0 ? `T-${made.long}` : `T-${made.firstToday}`);
      const id = i % 2 === 0 ? made.long : made.firstToday;
      await page.waitForSelector(`.group[data-group='found'] .row[data-task-id='${id}']`, { state: "attached" });
      await page.click(`.row[data-task-id='${id}'] .row-title`);
      await page.waitForFunction((ref) => document.querySelector("#detail-facts dd[data-fact='id']")?.textContent === ref, `T-${id}`);
      if (i % 5 === 0) marks.push(`${(await tab()).toFixed(0)}`);
    }
    say(`the page's memory, the long trail and a short task opened in turn 20 times: ${before.toFixed(0)} MB before, then ${marks.join(", ")} MB after each five`);
  }

  // Typing in Add a task: each key reads the words for a day.
  {
    await page.fill(".search-input", "");
    await page.waitForSelector(".group[data-group='today']", { state: "attached" });
    await page.click(".quick-add input");
    const words = "Plan the trip to Lisbon fri";
    const at = performance.now();
    await page.keyboard.type(words);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(null))));
    say(`typing ${words.length} keys in Add a task: ${((performance.now() - at) / words.length).toFixed(1)} ms a key, the driver's own time included`);
    await stalls("typing in Add a task");
    await page.fill(".quick-add input", "");
  }

  // Search, a key at a time: from the key to the list's last drawing.
  await page.fill(".search-input", "");
  await page.waitForSelector(".group[data-group='today']", { state: "attached" });
  await page.click(".search-input");
  {
    const took: number[] = [];
    for (const key of ["b", "a", "n", "k"]) {
      const at = await page.evaluate(() => performance.now());
      await page.keyboard.press(key);
      await new Promise((resolve) => setTimeout(resolve, 900));
      const drawn = await page.evaluate(() => (window as unknown as { b40: { drawn: number } }).b40.drawn);
      took.push(drawn - at);
    }
    say(`search, a key to the list's last drawing (150 ms of it is the pause before searching): ${took.map(ms).join(", ")}; rows found ${await rows()}`);
    await stalls("four keys of search");
  }
  await page.fill(".search-input", "");
  await page.waitForSelector(".group[data-group='today']", { state: "attached" });

  // Tabs.
  await timed("Tasks to Done", () => page.click("#tabs .tab[data-tab='done']"), () => page.waitForSelector("section.group[data-group^='done:']", { state: "attached" }));
  say(`rows on Done: ${await rows()}`);
  await timed("Done to Tasks", () => page.click("#tabs .tab[data-tab='tasks']"), () => page.waitForSelector(".group[data-group='today']", { state: "attached" }));
  await timed("Tasks to Review", () => page.click("#tabs .tab[data-tab='review']"), () => page.waitForSelector("#view[data-tab='review'], #view .review-empty, .group[data-group='waiting']", { state: "attached" }));
  await page.click("#tabs .tab[data-tab='tasks']");
  await page.waitForSelector(".group[data-group='today']", { state: "attached" });

  // Idle: what the app's processes use while nothing changes.
  await app.evaluate(({ app }) => app.getAppMetrics());
  await new Promise((resolve) => setTimeout(resolve, 5_000));
  const cpu = await app.evaluate(({ app }) => app.getAppMetrics().map((m) => `${m.type} ${m.cpu.percentCPUUsage.toFixed(1)}%`));
  say(`idle for 5 s, processor use: ${cpu.join("; ")}`);
  await memory("at the end");
  say(`the tasks file at the end: ${mb(size(file) + size(`${file}-wal`))} (its -wal ${mb(size(`${file}-wal`))})`);
  await app.close();
});

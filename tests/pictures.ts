// Pictures of the window, for judging how Brega looks by eye.
// Not a test, and not run by ./check: run it by hand after a build.
//
//   node scripts/build.mjs
//   PICTURES_DIR=<folder> node --test tests/pictures.ts
//
// It runs the real app hidden on a throwaway data folder (never the person's tasks,
// never the Mac's focus), sets up the same made-up list each time, and saves
// one PNG per scene, light and dark: <scene>-light.png and <scene>-dark.png.
// Run it before a change and after it into two folders, and the pictures can
// be set side by side. Add a scene when a change needs one.
import test, { type TestContext } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ElectronApplication, Page } from "playwright-core";
import { HANDOFF_STARTER } from "../src/launch/handoffs.ts";
import { OPEN_WITH, XATTR } from "../src/links/files.ts";
import { FIRST_DAY as FIRST_SCENE_DAY, SCENES as SCENE_IDS } from "../src/renderer/shell/scenes.ts";
import { addDays, openStore, today, type Actor, type SessionRecord, type Store } from "../src/store/index.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { removeQuietly, SCRATCH_PREFIX } from "./helpers/scratch.ts";
import { setLimit } from "./helpers/time-limit.ts";
import { launchApp } from "./helpers/window.ts";
import { writeChosenLists } from "../src/main/reminder-lists.ts";
import { remindersStandIn } from "./helpers/reminders-standin.ts";
import { waitingReminder } from "./helpers/waiting-reminders.ts";
import { ask, asking, handOff as handOffDecisions } from "./helpers/decisions.ts";
import { launchctlStandIn, madeUpApp } from "./helpers/launchctl-standin.ts";
import { heartbeatHome, heartbeatTimer } from "./stranger-macs.ts";
import { markHandoffsRan } from "../src/launch/scheduler.ts";
import { OWN_LABEL, ownPlist } from "../src/launch/own-scheduler.ts";

// About a hundred scenes, each in a window of its own: more than the five
// minutes a test file gets (not measured, as a full run takes minutes and
// makes some two hundred pictures). Half an hour is ample, and still stops a
// run that hangs.
setLimit(30 * 60);

const OUT = process.env.PICTURES_DIR;
const YOU: Actor = { kind: "you", via: "window" };
const AGENT: Actor = { kind: "own session", via: "connector" };

const day = (offset: number) => today(new Date(Date.now() + offset * 86_400_000));

const NOTES = [
  "Read the lease before Friday's call and leave comments in Corillo.",
  "",
  "The lease: ~/Documents/lease-renewal.md",
  "Background: https://example.com/leases/overview",
  "",
  "Questions to settle:",
  "1. Is the new rent fair for the area?",
  "2. Do we sign for one year or two?",
].join("\n");

/** Twelve open tasks in three groups, all made up, plus one done, one dropped and one an agent finished. */
function fill(store: Store): { open: number; done: number } {
  const add = (title: string, due: string | null, notes = "", who: Actor = YOU) => store.addTask(who, { title, due, notes }).id;
  add("Renew the car registration", day(-2));
  add("Reply to Dana about the offsite dates", day(-1));
  const open = add("Review the lease renewal", day(0), NOTES);
  add("Book a physio appointment", day(0));
  add("Order more coffee beans", day(0));
  add("Write the weekly update", day(0));
  add("Call the bank about the new card", day(0));
  add("Plan the Lisbon trip", day(1));
  add("Pick up the dry cleaning", day(1));
  add("Send the photos to Mom", day(1));
  add("Back up the old laptop", day(1));
  add("Read the chapter on habits", day(1));
  const done = add("Pay the electricity bill", day(-1));
  store.finishTask(YOU, done, "Paid online.");
  const dropped = add("Return the library books", day(-3));
  store.dropTask(YOU, dropped);
  const agents = add("Summarise this week's reading notes", day(0), "Short summary for the weekly update.", AGENT);
  store.finishTask(AGENT, agents, "Wrote the summary into the weekly update draft.");
  return { open, done };
}

async function size(app: ElectronApplication, width: number, height: number) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
}

async function scheme(app: ElectronApplication, dark: boolean) {
  await app.evaluate(({ nativeTheme }, d) => void (nativeTheme.themeSource = d ? "dark" : "light"), dark);
}

const settle = (page: Page) => page.waitForTimeout(400);

async function openTask(page: Page, id: number) {
  await page.click(`.row[data-task-id='${id}'] .row-title`);
  await page.waitForSelector("#detail-fields .edit-notes");
}

async function tab(page: Page, key: "tasks" | "review" | "decisions" | "done") {
  await page.click(`.tab[data-tab='${key}']`);
  await settle(page);
}

/** Batch 36: a home with the desks file a decision names, and a folder standing in for Corillo. */
function decisionsHome(t: TestContext): Record<string, string> {
  const home = linksHome(t);
  writeFileSync(join(home.TASKS_LINKS_HOME!, "Documents", "desks.md"), "# Desks\n");
  return home;
}

/** Batch 36: decisions as in the plan's pictures, asked by agent sessions; gives the one about the desk. */
function decisions36(store: Store): number {
  const hours = (n: number) => new Date(Date.now() - n * 3_600_000);
  ask(store, asking("Home office", "Cancel the old scanner's cloud plan and delete its stored scans?", { reason: "deletes_data", reasonWhy: "Its scans go for good once the plan ends.", whatWaits: "Clearing out the old scanner." }), hours(9 * 24));
  const desk = ask(
    store,
    asking("Home office", "Buy the second standing desk now, at $420?", {
      reasonWhy: "It is $420 from the home budget.",
      whatWaits: "Ordering the cable trays and finishing the layout plan.",
      files: ["~/Documents/desks.md"],
      options: [
        { name: "Buy it now, at $420", means: "The same desk as the first one, on sale until Sunday.", changes: "two matching desks this week; December's home budget is used up." },
        { name: "Wait for the January sale", means: "Likely about $80 less, but not certain.", changes: "the second desk comes in about six weeks; the room stays half set up." },
        { name: "Skip it and keep the old table", means: "Nothing is bought.", changes: "nothing is spent; the layout plan is redone for one desk." },
      ],
      pickWhy: "The sale ends Sunday, and two of the same desk sit at one height, which the layout plan needs.",
    }),
    hours(3),
  ).id;
  const trainer = handOffDecisions(store);
  ask(store, asking("Training block", "Move Thursday's heavy day to Saturday?", { reason: "needs_time", reasonWhy: "Saturday is a family day.", whatWaits: "Next week's plan." }), hours(4 * 24), trainer.actor, trainer.key, true);
  ask(store, asking("Blog: the habits series", "Publish part 2 this Friday, or hold it for part 3?", { reason: "publishes_or_shares", reasonWhy: "It goes out under your name.", whatWaits: "Scheduling the post." }), hours(24));
  return desk;
}

/** The tasks a scene can open: from the list every scene has, and the one its own `extra` added. */
interface Ids {
  open: number;
  done: number;
  extra: number;
}

/** One scene: get the window to it, then a picture in light and one in dark. */
interface Scene {
  name: string;
  width: number;
  height: number;
  /** One more task, for this scene only, added after the list every scene has. Gives its ID. */
  extra?: (store: Store) => number;
  /** More environment for the app, for this scene only: given, or made for the scene's run (a folder it needs, say). */
  env?: Record<string, string> | ((t: TestContext) => Record<string, string>);
  /** No tasks at all: the list every scene has is left out. */
  bare?: boolean;
  /** Only what this finds, with 16 pixels around it, so a small change shows on a phone (Batch 15). */
  crop?: string;
  /** Gets the window to the scene. Returns the page to picture, if it isn't the main window's. */
  set: (app: ElectronApplication, page: Page, ids: Ids, store: Store, t: TestContext) => Promise<Page | void>;
}

/** The test agents (Writer, Trainer and two more), so a scene's agent names don't depend on this Mac's. */
const TEST_ENV = { TASKS_AGENTS_DIR: TEST_AGENTS };

/** A task an agent made in a hand-off nobody watched, waiting for your OK. */
function waitingTask(store: Store): number {
  const inbox = store.addTask(YOU, { title: "Sort the inbox" });
  store.handOff(YOU, inbox.id, "claude");
  const { session } = store.startSession(HANDOFF_STARTER, inbox.id, "claude", { handoff: true });
  const run: Actor = { kind: "started session", via: "connector", session };
  return store.addTask(run, { title: "Renew both passports before March", due: day(3), notes: "Both expire in March. The forms are on the government site." }).id;
}

/** A task Writer's session is working on now, in a pane in Rex. */
function runningTask(store: Store): number {
  const id = store.addTask(YOU, { title: "Draft the blog intro", due: day(0), notes: "Two paragraphs on why a to-do app should stay light." }).id;
  const { session } = store.startSession(YOU, id, "writer");
  store.setSessionPlace(YOU, session.id, "pane-1");
  return id;
}

/** A task handed to Trainer for tomorrow morning. */
function handedTask(store: Store): number {
  const id = store.addTask(YOU, { title: "Plan next week's training block", due: day(0), notes: "Three days, garage gym." }).id;
  const nine = new Date(Date.now() + 86_400_000);
  nine.setHours(9, 0, 0, 0);
  store.handOff(YOU, id, "trainer", nine);
  return id;
}

/** A task Writer handed back with its reason, its session over (Batch 10, F-11). */
function handedBackTask(store: Store): number {
  const id = store.addTask(YOU, { title: "Choose the newsletter's opening line", due: day(0), notes: "Three openings in the draft." }).id;
  const { session } = store.startSession(YOU, id, "writer");
  store.setSessionPlace(YOU, session.id, "pane-1");
  const writer: Actor = { kind: "started session", via: "connector", session };
  store.handBack(writer, id, "The three openings are in the draft. Which one sounds like you is your call.");
  store.endSession(YOU, session.id);
  return id;
}

/** A task whose session stopped before it was done, with the note it left (F-11). */
function stoppedTask(store: Store): number {
  const id = store.addTask(YOU, { title: "Write the conference abstract", due: day(0) }).id;
  const { session } = store.startSession(YOU, id, "writer");
  store.setSessionPlace(YOU, session.id, "pane-1");
  store.addTrailLine({ kind: "started session", via: "connector", session }, id, "Outlined three openings; the second needs a number from you.");
  store.endSession(YOU, session.id);
  return id;
}

/** A task with Writer under Who and nothing set to start it (F-12). */
const whoAgentTask = (store: Store) => store.addTask(YOU, { title: "Sketch the garden plan", due: day(0), who: "writer" }).id;

/** A task an agent finished, its note with a path in it, under the title (F-10). */
function agentFinishedTask(store: Store): number {
  const own: Actor = { kind: "own session", via: "connector" };
  const id = store.addTask(own, { title: "Compare three standing desks", due: day(0) }).id;
  store.finishTask(own, id, "Compared all three. The second is the best value for a garage office.\nThe table is in ~/Documents/desks.md.");
  return id;
}

/** A task that comes back on Monday, Wednesday and Friday. */
const weeklyTask = (store: Store) => store.addTask(YOU, { title: "Water the plants", due: day(0), repeat: { every: "week", interval: 1, weekdays: ["mon", "wed", "fri"] } }).id;

/** A task about a file and a page, each on a line of its own, with more of each inside a sentence (Batch 9, item 8). */
function linksTask(store: Store): number {
  const notes = [
    "Read the lease before Friday's call and leave comments in Corillo.",
    "",
    "~/Documents/lease-renewal.md",
    "https://example.com/leases/overview",
    "",
    "Background: last year's lease is in ~/Documents/lease-2025.pdf, and the rent history is at https://example.com/leases/history.",
  ].join("\n");
  return store.addTask(YOU, { title: "Comment on the lease renewal", due: day(0), notes }).id;
}

/** A home with the files linksTask names, and a folder standing in for Corillo: nothing real is looked at or opened. */
function linksHome(t: TestContext): Record<string, string> {
  const home = mkdtempSync(join(tmpdir(), SCRATCH_PREFIX));
  t.after(() => removeQuietly(home));
  mkdirSync(join(home, "Documents"));
  writeFileSync(join(home, "Documents", "lease-renewal.md"), "# Lease renewal\n");
  writeFileSync(join(home, "Documents", "lease-2025.pdf"), "%PDF-1.4\n");
  mkdirSync(join(home, "Corillo.app"));
  return { TASKS_LINKS_HOME: home, TASKS_CORILLO: join(home, "Corillo.app") };
}

/** The Agents side, with the scene's own task open. */
async function openAgents(page: Page, id: number) {
  await page.click(".whose-option[data-whose='agents']");
  await settle(page);
  await openTask(page, id);
}

const SCENES: Scene[] = [
  { name: "list", width: 900, height: 640, set: async (_app, page) => void (await tab(page, "tasks")) },
  { name: "list-wide", width: 1600, height: 900, set: async (_app, page) => void (await tab(page, "tasks")) },
  { name: "task-open", width: 900, height: 640, set: async (_app, page, ids) => openTask(page, ids.open) },
  { name: "task-wide", width: 1600, height: 900, set: async (_app, page, ids) => openTask(page, ids.open) },
  { name: "task-narrow", width: 560, height: 640, set: async (_app, page, ids) => openTask(page, ids.open) },
  {
    name: "done-open",
    width: 900,
    height: 640,
    set: async (_app, page, ids) => {
      await tab(page, "done");
      await openTask(page, ids.done);
    },
  },
  { name: "review", width: 900, height: 640, set: async (_app, page) => void (await tab(page, "review")) },
  {
    name: "help",
    width: 900,
    height: 640,
    set: async (app, page) => {
      const before = app.windows().length;
      await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("help")!.click());
      await settle(page);
      // Help in a window of its own, once it has one.
      const windows = app.windows();
      return windows.length > before ? windows[windows.length - 1] : undefined;
    },
  },
  // Batch 12, item 4: Help's keys, the table of two columns, scrolled to.
  {
    name: "help-keys",
    width: 900,
    height: 640,
    set: async (app, page) => {
      const before = app.windows().length;
      await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("help")!.click());
      await settle(page);
      const windows = app.windows();
      const help = windows.length > before ? windows[windows.length - 1] : undefined;
      await help?.evaluate(() => document.getElementById("help-keys")!.scrollIntoView());
      return help;
    },
  },
  // Batch 17, item 6: Help's line on Start, cropped so a phone shows it: how an agent this Mac lacks shows.
  {
    name: "b17-help",
    width: 900,
    height: 640,
    crop: "#help-agents + ul > li:first-child",
    set: async (app, page) => {
      const before = app.windows().length;
      await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("help")!.click());
      await settle(page);
      const windows = app.windows();
      const help = windows.length > before ? windows[windows.length - 1] : undefined;
      await help?.evaluate(() => document.getElementById("help-agents")!.scrollIntoView());
      return help;
    },
  },
  // Batch 9, the layout: just short of the width where the empty pane appears, the divider at each end, the Done tab in the narrowest window, and Review with a task open.
  { name: "list-short-of-pane", width: 756, height: 640, set: async (_app, page) => void (await tab(page, "tasks")) },
  // Batch 12, item 1: the scene in the empty pane, at the narrowest pane, a short window, and a very wide one.
  // With "list" (usual), "list-wide" and "first-run", these are the scene's pictures.
  { name: "scene-narrow", width: 780, height: 640, set: async (_app, page) => void (await tab(page, "tasks")) },
  { name: "scene-short", width: 1000, height: 400, set: async (_app, page) => void (await tab(page, "tasks")) },
  { name: "scene-huge", width: 2560, height: 1440, set: async (_app, page) => void (await tab(page, "tasks")) },
  {
    name: "divider-left",
    width: 900,
    height: 640,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      await dragDivider(page, 0);
    },
  },
  {
    name: "divider-right",
    width: 900,
    height: 640,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      await dragDivider(page, 900);
    },
  },
  {
    name: "done-narrow",
    width: 560,
    height: 640,
    set: async (_app, page, ids) => {
      await tab(page, "done");
      await openTask(page, ids.done);
    },
  },
  {
    name: "review-open",
    width: 900,
    height: 640,
    set: async (_app, page) => {
      await tab(page, "review");
      await page.click("#view .row .row-title");
      await page.waitForSelector("#detail-fields .edit-notes");
    },
  },
  // A task in each state the details pane draws differently (Batch 9, items 6 and 7), with the test agents.
  {
    name: "task-waiting",
    width: 900,
    height: 640,
    env: TEST_ENV,
    extra: waitingTask,
    set: async (_app, page, ids) => {
      await tab(page, "review");
      await openTask(page, ids.extra);
    },
  },
  { name: "task-running", width: 900, height: 640, env: TEST_ENV, extra: runningTask, set: async (_app, page, ids) => openAgents(page, ids.extra) },
  { name: "task-handed", width: 900, height: 640, env: TEST_ENV, extra: handedTask, set: async (_app, page, ids) => openAgents(page, ids.extra) },
  // Batch 10: where a task stands, under its row of actions, and what an agent did, under its title.
  { name: "task-handed-back", width: 900, height: 640, env: TEST_ENV, extra: handedBackTask, set: async (_app, page, ids) => openTask(page, ids.extra) },
  { name: "task-stopped", width: 900, height: 640, env: TEST_ENV, extra: stoppedTask, set: async (_app, page, ids) => openTask(page, ids.extra) },
  { name: "task-who-agent", width: 900, height: 640, env: TEST_ENV, extra: whoAgentTask, set: async (_app, page, ids) => openAgents(page, ids.extra) },
  {
    name: "task-agent-finished",
    width: 900,
    height: 640,
    env: TEST_ENV,
    extra: agentFinishedTask,
    set: async (_app, page, ids) => {
      await tab(page, "done");
      await openTask(page, ids.extra);
    },
  },
  { name: "task-repeat-narrow", width: 560, height: 640, env: TEST_ENV, extra: weeklyTask, set: async (_app, page, ids) => openTask(page, ids.extra) },
  // Batch 9, item 8: links in the notes, and buttons for the file and the page the task is about.
  { name: "task-links", width: 900, height: 640, env: linksHome, extra: linksTask, set: async (_app, page, ids) => openTask(page, ids.extra) },
  { name: "task-links-narrow", width: 560, height: 640, env: linksHome, extra: linksTask, set: async (_app, page, ids) => openTask(page, ids.extra) },
  // Batch 9, item 10, the polish pass: the screens the scenes above don't reach.
  { name: "list-empty", width: 900, height: 640, bare: true, set: async (_app, page) => void (await tab(page, "tasks")) },
  { name: "list-long", width: 900, height: 900, extra: longList, set: async (_app, page) => void (await tab(page, "tasks")) },
  // Batch 10: the first run says how to add a task, with the keys in Add a task (F-22); "Show fewer" after "N more" (F-32).
  {
    name: "first-run",
    width: 900,
    height: 640,
    bare: true,
    set: async (_app, page) => void (await page.waitForFunction(() => document.activeElement?.classList.contains("quick-add-input"))),
  },
  // Batch 10, F-21: with the pane, Add a task and Search span the details column; a day typed shows the hint in Search's place.
  {
    name: "tools-wide",
    width: 1600,
    height: 900,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      await page.fill(".quick-add-input", "Call the plumber fri");
      await page.waitForSelector(".quick-add-hint:not([hidden])");
    },
  },
  {
    name: "show-fewer",
    width: 900,
    height: 900,
    extra: longList,
    set: async (_app, page) => {
      await tab(page, "tasks");
      await page.click(".group[data-group='today'] .group-more");
      await page.locator(".group[data-group='today'] .group-fewer").scrollIntoViewIfNeeded();
    },
  },
  {
    name: "list-all",
    width: 900,
    height: 640,
    env: TEST_ENV,
    extra: (store) => (handedTask(store), runningTask(store)),
    set: async (_app, page) => {
      await page.click(".whose-option[data-whose='all']");
      await settle(page);
    },
  },
  {
    name: "search",
    width: 900,
    height: 640,
    set: async (_app, page) => {
      await page.fill(".search-input", "lease");
      await page.waitForSelector("#view[data-tab='search']");
      await settle(page);
    },
  },
  {
    name: "add-a-task",
    width: 900,
    height: 640,
    set: async (_app, page) => {
      await page.fill(".quick-add-input", "Call the plumber fri");
      await page.waitForSelector(".quick-add-hint:not([hidden])");
    },
  },
  {
    name: "notice",
    width: 900,
    height: 640,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      await page.click(".edit-drop");
      await page.waitForSelector("#notice:not(:empty)");
    },
  },
  {
    name: "wide-divider-right",
    width: 1600,
    height: 900,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      await dragDivider(page, 1600);
    },
  },
  // Batch 10: each error the window can show, pictured before and after.
  {
    name: "error-start",
    width: 900,
    height: 640,
    env: (t) => {
      const stand = standIns(t);
      stand.rexMode({ fail: ["new", "window new"] });
      return stand.env();
    },
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      await page.click("#detail-start .start-button");
      await page.waitForSelector("#detail-start .start-said", { timeout: 10_000 });
    },
  },
  {
    name: "error-link-gone",
    width: 900,
    height: 640,
    env: (t) => (goneHome = linksHome(t)),
    extra: linksTask,
    set: async (_app, page, ids) => {
      await openTask(page, ids.extra);
      // The file goes after the task opened with its button, as when the person moves it away.
      rmSync(join(goneHome.TASKS_LINKS_HOME!, "Documents", "lease-renewal.md"));
      await page.click("#detail-fields .open-button");
      await page.waitForSelector("#notice:not(:empty)");
    },
  },
  {
    name: "error-day",
    width: 900,
    height: 640,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      const due = "#detail-fields input.edit-day[aria-label='Due']";
      await page.fill(due, "someday soon");
      await page.press(due, "Tab");
      // Kept in the box, with a line under it (F-15).
      await page.waitForSelector("#detail-fields .edit-day-bad:not([hidden])");
    },
  },
  {
    // Batch 17, item 5: the task's PDF was set (in Get Info) to open in an app of its own, so its button is refused.
    name: "error-link-own-app",
    width: 900,
    height: 640,
    env: (t) => {
      const home = linksHome(t);
      execFileSync(XATTR, ["-w", OPEN_WITH, "made-up app", join(home.TASKS_LINKS_HOME!, "Documents", "lease-2025.pdf")]);
      return home;
    },
    extra: (store) => store.addTask(YOU, { title: "Sign last year's lease again", due: day(0), notes: "Print it, sign it and scan it back.\n\n~/Documents/lease-2025.pdf" }).id,
    set: async (_app, page, ids) => {
      await openTask(page, ids.extra);
      await page.click("#detail-fields .open-button");
      await page.waitForSelector("#notice:not(:empty)");
    },
  },
  {
    name: "error-busy",
    width: 900,
    height: 640,
    set: async (_app, page, ids, store, t) => {
      // Another program holds the tasks file for longer than the window waits (10 s): the tick isn't made.
      const busy = new DatabaseSync(store.file);
      t.after(() => busy.isOpen && busy.close());
      busy.exec("BEGIN IMMEDIATE");
      await page.click(`.row[data-task-id='${ids.open}'] .row-done`);
      // The failure, with its close button: it stays until closed (Batch 10 review, R-10).
      await page.waitForSelector("#notice[data-how='failed'] .notice-close", { timeout: 20_000 });
      // Let go before the pictures; the failure stays.
      busy.exec("ROLLBACK");
      await settle(page);
    },
  },
  {
    name: "waiting-file",
    width: 900,
    height: 640,
    set: async (_app, page, ids, store, t) => {
      // Another program holds the tasks file: after about a second the window says it is waiting, until the answer comes.
      const busy = new DatabaseSync(store.file);
      t.after(() => busy.isOpen && busy.close());
      busy.exec("BEGIN IMMEDIATE");
      await page.click(`.row[data-task-id='${ids.open}'] .row-done`);
      await page.waitForSelector("#notice[data-how='waiting']", { timeout: 5_000 });
      // Let go well after the two pictures and well before the 10-second wait runs out.
      setTimeout(() => busy.isOpen && busy.exec("ROLLBACK"), 6_000);
    },
  },
  // Batch 10, two changes to how the person works that no other scene shows.
  {
    name: "escape-kept",
    width: 900,
    height: 640,
    extra: (store) => store.addTask(YOU, { title: "Water the plants", due: day(0), notes: "The ones on the porch." }).id,
    set: async (_app, page, ids) => {
      await openTask(page, ids.extra);
      await page.click("#detail-fields .edit-notes");
      await page.keyboard.press("ControlOrMeta+ArrowDown");
      await page.keyboard.type(" And the fern by the door.");
      await page.keyboard.press("Escape");
      await settle(page);
    },
  },
  {
    name: "review-undo",
    width: 900,
    height: 640,
    set: async (app, page) => {
      await tab(page, "review");
      await page.click(".row-looks-good");
      await page.waitForSelector(".row-looks-good", { state: "detached" });
      await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("undo")!.click());
      await page.waitForSelector(".row-looks-good");
      await page.waitForSelector("#notice:not(:empty)");
    },
  },
  {
    // Batch 11, F12: a hand-off nobody watched added a line to the notes of a task about a file and a page, and handed it back. Its links are off.
    name: "task-links-off",
    width: 900,
    height: 640,
    env: linksHome,
    extra: (store) => {
      const id = linksTask(store);
      store.handOff(YOU, id, "claude");
      const { session } = store.startSession(HANDOFF_STARTER, id, "claude", { handoff: true });
      const run: Actor = { kind: "started session", via: "connector", session };
      store.updateTask(run, id, { notes: `${store.getTask(YOU, id).notes}\n\nThe statements: https://example.com/statements` });
      store.handBack(run, id, "Added where the statements are. The review itself is yours.");
      store.endSession(HANDOFF_STARTER, session.id);
      return id;
    },
    set: async (_app, page, ids) => openTask(page, ids.extra),
  },
  // Batch 11, how the keys show (G-3, G-5, G-9, G-15) and deferred rows' words (G-7).
  {
    name: "list-deferred",
    width: 900,
    height: 640,
    env: TEST_ENV,
    extra: (store) => {
      store.addTask(YOU, { title: "Ask Writer for the intro", due: day(0), deferUntil: day(1), who: "writer" });
      return store.addTask(YOU, { title: "Water the ferns", due: day(0), deferUntil: day(2) }).id;
    },
    set: async (_app, page) => {
      await page.click(".whose-option[data-whose='all']");
      await page.click(".show-deferred input");
      await page.waitForSelector(".row.deferred");
      await page.mouse.move(2, 2);
    },
  },
  { name: "keys-add-a-task", width: 900, height: 640, set: async (_app, page) => keysOn(page, ".quick-add-input") },
  {
    name: "keys-due",
    width: 900,
    height: 640,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      await keysOn(page, "#detail-fields input.edit-day[aria-label='Due']");
    },
  },
  {
    name: "keys-bad-day",
    width: 900,
    height: 640,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      const due = "#detail-fields input.edit-day[aria-label='Due']";
      await page.fill(due, "someday soon");
      await page.press(due, "Tab");
      await page.waitForSelector("#detail-fields .edit-day-bad:not([hidden])");
      await keysOn(page, due);
    },
  },
  {
    name: "keys-divider",
    width: 900,
    height: 640,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      await keysOn(page, "#divider");
    },
  },
  {
    name: "keys-list",
    width: 900,
    height: 640,
    set: async (_app, page, ids) => {
      // Where the keys wait after the open task leaves the list (Batch 10, F-4).
      await openTask(page, ids.open);
      await keysOn(page, "#view");
    },
  },
  {
    name: "keys-actions",
    width: 900,
    height: 640,
    set: async (_app, page, ids) => {
      // Where the keys wait after the button they were on goes (Batch 10, F-4).
      await openTask(page, ids.open);
      await keysOn(page, "#detail .task-actions");
    },
  },
  {
    name: "keys-bring-back",
    width: 900,
    height: 640,
    set: async (_app, page) => {
      await tab(page, "done");
      await keysOn(page, ".row[data-status='dropped'] .row-done");
    },
  },
  // Batch 11's two changes to how the person works: Down stops on a closed group's heading (G-8), and the arrows move between the tabs (G-14).
  {
    name: "keys-heading",
    width: 900,
    height: 640,
    set: async (_app, page) => {
      await keysOn(page, ".row:last-of-type");
      await page.locator(".row").last().evaluate((el: HTMLElement) => el.focus());
      await page.keyboard.press("ArrowDown");
      await settle(page);
    },
  },
  {
    name: "keys-tabs",
    width: 900,
    height: 640,
    set: async (_app, page) => {
      await keysOn(page, ".tab[aria-selected='true']");
      await page.keyboard.press("ArrowRight");
      await settle(page);
    },
  },
  // Batch 12, item 5: Done in groups by day, the last week open, older days closed.
  { name: "done-days", width: 900, height: 640, extra: doneDays, set: async (_app, page) => void (await tab(page, "done")) },
  // Batch 12, item 7: the dot on a row an agent handed back, with the task closed.
  { name: "list-handed-back", width: 900, height: 640, env: TEST_ENV, extra: handedBackTask, set: async (_app, page) => void (await tab(page, "tasks")) },
  // Batch 12, item 2, a change to how the person works: Escape in Add a task and in a day box keeps what was typed (before: both emptied or put back).
  {
    name: "escape-day-kept",
    width: 900,
    height: 640,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      await page.click(".quick-add-input");
      await page.keyboard.type("Call the plumber fri");
      await page.keyboard.press("Escape");
      await page.click("#detail-fields input.edit-day[aria-label='Due']");
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.type("someday soon");
      await page.keyboard.press("Escape");
      await page.waitForSelector("#detail-fields .edit-day-bad:not([hidden])", { timeout: 2_000 }).catch(() => undefined);
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  // Batch 12, item 6: more ways to type a day. Due read from "next tue", and quick add's reading of "in 2 weeks" (before: "next tue" was marked, and quick add read nothing).
  {
    name: "day-words",
    width: 900,
    height: 640,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      const due = "#detail-fields input.edit-day[aria-label='Due']";
      await page.fill(due, "next tue");
      await page.press(due, "Tab");
      await page.click(".quick-add-input");
      await page.keyboard.type("Renew the lease in 2 weeks");
      await page.waitForSelector(".quick-add-hint:not([hidden])", { timeout: 2_000 }).catch(() => undefined);
      await page.evaluate(() => (document.documentElement.style.caretColor = "transparent"));
      await settle(page);
    },
  },
  // Batch 12, item 8: the person typed in the title while Writer changed it. Theirs is kept, and the notice says so (before: nothing said).
  {
    name: "same-task-typed-over",
    width: 900,
    height: 640,
    env: TEST_ENV,
    extra: (store) => {
      const id = store.addTask(YOU, { title: "Renew the lease", due: day(0), notes: "Call the landlord." }).id;
      writerOnIt = store.startSession(YOU, id, "writer").session;
      return id;
    },
    set: async (_app, page, ids, store) => {
      // In progress with Writer: under All.
      await page.keyboard.press("Alt+Meta+Digit3");
      await page.waitForSelector(`.row[data-task-id='${ids.extra}']`);
      await openTask(page, ids.extra);
      await page.click("#detail-fields .edit-title");
      await page.keyboard.press("End");
      await page.keyboard.type(" for two years");
      store.updateTask({ kind: "started session", via: "connector", session: writerOnIt! }, ids.extra, { title: "Renew the lease by Friday" });
      await page.waitForTimeout(1_500);
      await page.keyboard.press("Escape");
      await page.waitForSelector("#notice:not(:empty)", { timeout: 3_000 }).catch(() => undefined);
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  // Batch 12 review, B12-R4: the person typed a day in Due while Writer changed it. Theirs is kept, and the notice says so, as for the title (before: nothing said).
  {
    name: "same-task-typed-over-due",
    width: 900,
    height: 640,
    env: TEST_ENV,
    extra: (store) => {
      const id = store.addTask(YOU, { title: "Renew the lease", due: day(0), notes: "Call the landlord." }).id;
      writerOnIt = store.startSession(YOU, id, "writer").session;
      return id;
    },
    set: async (_app, page, ids, store) => {
      await page.keyboard.press("Alt+Meta+Digit3");
      await page.waitForSelector(`.row[data-task-id='${ids.extra}']`);
      await openTask(page, ids.extra);
      await page.fill("#detail-fields input.edit-day[aria-label='Due']", "in 3 days");
      store.updateTask({ kind: "started session", via: "connector", session: writerOnIt! }, ids.extra, { due: day(1) });
      await page.waitForTimeout(1_500);
      await page.keyboard.press("Escape");
      await page.waitForSelector("#notice:not(:empty)", { timeout: 3_000 }).catch(() => undefined);
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  // Batch 12 review, B12-R1: quick add leaves a score at the end of a title whole, with no hint; a date with a slash is read after due, by or on (before: "4/5" was read as April 5).
  {
    name: "quick-add-score-whole",
    width: 900,
    height: 640,
    set: async (_app, page) => {
      await page.click(".quick-add-input");
      await page.keyboard.type("Rate the talk 4/5");
      await page.waitForSelector(".quick-add-hint:not([hidden])", { timeout: 1_000 }).catch(() => undefined);
      await page.evaluate(() => (document.documentElement.style.caretColor = "transparent"));
      await settle(page);
    },
  },
  // Batch 12, item 3: the notice's Undo ("notice" above shows it at a usual width): at the smallest window with a task open, with the keys on it, and what it says after undoing a change of Who that called a hand-off off.
  {
    name: "notice-narrow",
    width: 560,
    height: 640,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      await page.click(".edit-drop");
      await page.waitForSelector("#notice .notice-undo");
    },
  },
  {
    name: "notice-undo-keys",
    width: 900,
    height: 640,
    set: async (_app, page) => {
      await tab(page, "tasks");
      await page.click(".row-done");
      await page.waitForSelector("#notice .notice-undo");
      await keysOn(page, ".notice-undo");
    },
  },
  {
    name: "notice-handoff-off",
    width: 900,
    height: 640,
    env: TEST_ENV,
    extra: handedTask,
    set: async (_app, page, ids) => {
      await page.click(".whose-option[data-whose='all']");
      await settle(page);
      await openTask(page, ids.extra);
      await page.locator("#detail-fields").getByLabel("Who", { exact: true }).selectOption("");
      await page.waitForSelector("#notice .notice-undo");
      await page.click("#notice .notice-undo");
      await page.waitForFunction(() => document.getElementById("notice")!.textContent!.includes("still off"));
      await page.mouse.move(2, 2);
    },
  },
  // Batch 13, what the keyboard round left. With a task open and the keys on its row, one press of Tab: where the keys land (L-5).
  {
    name: "b13-tab-from-list",
    width: 900,
    height: 640,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      await keysOn(page, `.row[data-task-id='${ids.open}'] .row-done`);
      await page.keyboard.press("Tab");
      await settle(page);
    },
  },
  {
    // The Mac's "Increase contrast" on (item 2).
    name: "b13-contrast-more",
    width: 900,
    height: 640,
    set: async (_app, page, ids) => {
      await page.emulateMedia({ contrast: "more" });
      await openTask(page, ids.open);
      await keysOn(page, `.row[data-task-id='${ids.open}'] .row-done`);
    },
  },
  {
    // A notice at the smallest window, a task open and another ticked (L-2).
    name: "b13-notice-smallest",
    width: 560,
    height: 400,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      await page.click(".row-done");
      await page.waitForSelector("#notice .notice-undo");
      await page.mouse.move(2, 2);
    },
  },
  { name: "b13-start-missing", width: 900, height: 640, env: TEST_ENV, extra: missingAgentTask, set: async (_app, page, ids) => openAgents(page, ids.extra) },
  { name: "b13-start-guess", width: 900, height: 640, env: TEST_ENV, extra: plantsTask, set: async (_app, page, ids) => openTask(page, ids.extra) },
  { name: "b13-waiting-row", width: 900, height: 640, extra: waitingTask, set: async (_app, page) => void (await tab(page, "review")) },
  { name: "b13-narrow-list", width: 560, height: 640, set: async (_app, page) => void (await tab(page, "tasks")) },
  // Batch 16, item 1: the top bar, cropped so a phone shows it: Add a task and Search clear of the line, with the pane and without.
  { name: "b16-top-bar", width: 900, height: 640, crop: "#top", set: async (_app, page) => void (await tab(page, "tasks")) },
  { name: "b16-top-bar-narrow", width: 560, height: 640, crop: "#top", set: async (_app, page) => void (await tab(page, "tasks")) },
  // Batch 17, item 1: a search with 245 matches, the oldest of them past due and most of them done: what comes first.
  {
    name: "b17-search",
    width: 900,
    height: 640,
    extra: permitHistory,
    set: async (_app, page) => {
      await page.fill(".search-input", "permit");
      await page.waitForSelector("#view[data-tab='search']");
      await settle(page);
    },
  },
  // Batch 15, item 1: a task Trainer's session stopped on, whose words match no agent: what Start names.
  { name: "b15-start-stopped", width: 900, height: 640, env: TEST_ENV, extra: shoesTask, set: async (_app, page, ids) => openTask(page, ids.extra) },
  // Batch 15, item 2: the Mac's "Increase contrast" on, cropped so a phone shows it: the warm box with an agent's bar, the calm box, the notice.
  {
    name: "b15-contrast-stopped",
    width: 900,
    height: 640,
    env: TEST_ENV,
    extra: shoesTask,
    crop: "#detail-start",
    set: async (_app, page, ids) => {
      await page.emulateMedia({ contrast: "more" });
      await openTask(page, ids.extra);
      await page.mouse.move(2, 2);
    },
  },
  {
    name: "b15-contrast-back",
    width: 900,
    height: 640,
    env: TEST_ENV,
    extra: handedBackTask,
    crop: "#detail-start",
    set: async (_app, page, ids) => {
      await page.emulateMedia({ contrast: "more" });
      await openTask(page, ids.extra);
      await page.mouse.move(2, 2);
    },
  },
  {
    name: "b15-contrast-notice",
    width: 900,
    height: 640,
    crop: "#notice",
    set: async (_app, page) => {
      await page.emulateMedia({ contrast: "more" });
      await tab(page, "tasks");
      await page.click(".row-done");
      await page.waitForSelector("#notice .notice-undo");
      await page.mouse.move(2, 2);
    },
  },
  // Batch 16, item 2: the scene and its words in the middle of the empty pane, at the smallest window that shows it, a usual one and a very wide one.
  { name: "b16-centre-smallest", width: 757, height: 460, set: async (_app, page) => void (await tab(page, "tasks")) },
  { name: "b16-centre-usual", width: 1280, height: 800, set: async (_app, page) => void (await tab(page, "tasks")) },
  { name: "b16-centre-wide", width: 2560, height: 1440, set: async (_app, page) => void (await tab(page, "tasks")) },
  // Batch 16, item 3: each scene in the list on its own day, the empty pane at a usual size, cropped to it: b16-scene-<id>.
  ...SCENE_IDS.map(
    (id, i): Scene => ({
      name: `b16-scene-${id}`,
      width: 1280,
      height: 800,
      env: { TASKS_TEST_NOW: `${addDays(FIRST_SCENE_DAY, i)}T12:00:00` },
      crop: "#detail-none",
      set: async (_app, page) => {
        await tab(page, "tasks");
        await page.waitForSelector(`.detail-scene[data-scene="${id}"]`);
      },
    }),
  ),
  // Batch 19, item 2: Help's line on where sessions work, cropped so a phone shows it.
  {
    name: "b19-help-folder",
    width: 900,
    height: 640,
    crop: "#help-agents + ul > li:nth-child(2)",
    set: async (app, page) => {
      const before = app.windows().length;
      await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("help")!.click());
      await settle(page);
      const windows = app.windows();
      const help = windows.length > before ? windows[windows.length - 1] : undefined;
      await help?.evaluate(() => document.getElementById("help-agents")!.scrollIntoView());
      return help;
    },
  },
  // Batch 19, item 2: Settings, on a made-up home: no folder chosen, one chosen, and a refusal after it.
  { name: "b19-settings-none", width: 900, height: 640, env: settingsHome, set: async (app) => openSettingsWindow(app) },
  {
    name: "b19-settings-chosen",
    width: 900,
    height: 640,
    env: settingsHome,
    set: async (app) => {
      const settings = await openSettingsWindow(app);
      await pickAndChoose(app, settings, "Projects");
      return settings;
    },
  },
  {
    name: "b19-settings-refused",
    width: 900,
    height: 640,
    env: settingsHome,
    set: async (app) => {
      const settings = await openSettingsWindow(app);
      await pickAndChoose(app, settings, "Projects");
      await pickAndChoose(app, settings, ".ssh");
      return settings;
    },
  },
  // Batch 29, item 2: a folder of git's settings refused, after a folder was chosen.
  {
    name: "b29-settings-git",
    width: 900,
    height: 640,
    env: settingsHome,
    set: async (app) => {
      const settings = await openSettingsWindow(app);
      await pickAndChoose(app, settings, "Projects");
      await pickAndChoose(app, settings, ".config/git");
      return settings;
    },
  },
  // Batch 24, item 2, a change to how the person works: a task whose notes changed four times, its trail in sight.
  // Before: each old copy of the notes drawn whole. After: each folded under one line.
  { name: "b24-notes-fold", width: 900, height: 640, extra: notesChangedTask, set: async (_app, page, ids) => openTrail(page, ids.extra) },
  {
    name: "b24-notes-fold-narrow",
    width: 900,
    height: 640,
    extra: notesChangedTask,
    set: async (_app, page, ids) => {
      await openTask(page, ids.extra);
      await dragDivider(page, 900);
      await trailInSight(page);
    },
  },
  // Batch 25 words: start
  // F-7: a Mac with neither Claude Code nor Rex: the line under Start, and Start's arrow. Before: a warning box naming Claude Code only, the arrow live.
  {
    name: "b25-words-no-tools",
    width: 900,
    height: 640,
    env: { ...TEST_ENV, TASKS_CLAUDE: "/nonexistent/brega-pictures/claude", TASKS_REX: "/nonexistent/brega-pictures/rex" },
    crop: "#detail-start",
    set: async (_app, page, ids) => openTask(page, ids.open),
  },
  // F-18: the keys on Start. Before: a ring in the button's own colour, just outside it, running into the arrow.
  {
    name: "b25-words-start-ring",
    width: 900,
    height: 640,
    env: TEST_ENV,
    crop: "#detail-start",
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      await keysOn(page, "#detail-start .start-button");
    },
  },
  // F-12: Show in Rex with Rex not running. Before: "Couldn't find its tab in Rex (can't reach the Rex server)."
  {
    name: "b25-words-show-rex-down",
    width: 900,
    height: 640,
    env: (t) => b25WordsStandIns(t).env(),
    crop: "#detail-start",
    set: async (_app, page, ids) => {
      await b25WordsStarted(page, ids.open);
      b25WordsStand!.rexMode({ down: true });
      await page.click("#detail-start .start-show");
      await page.waitForSelector("#detail-start .start-said", { timeout: 10_000 });
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  // F-11: the session stopped while Show in Rex had the keys. Before: the keys on the whole row of actions. After: on Start.
  {
    name: "b25-words-after-stop",
    width: 900,
    height: 640,
    env: (t) => b25WordsStandIns(t).env(),
    crop: "#detail-start",
    set: async (_app, page, ids) => {
      await b25WordsStarted(page, ids.open);
      await keysOn(page, "#detail-start .start-show");
      b25WordsStand!.release();
      await page.waitForSelector("#detail-start .start-show", { state: "detached", timeout: 15_000 });
      await settle(page);
    },
  },
  // Batch 25 words: end
  // Batch 25 details: start
  // F-6: Add a task's hint at the usual size: "Due", the day in one form, the words it read (before: "Thu, Nov 19 · Keep").
  { name: "b25-add-hint", width: 900, height: 640, crop: "#top", set: async (_app, page) => typeInAdd(page, "Email Sam tomorrow") },
  // F-23: a bare short date, offered and kept in the title until made due (before: no hint, the date stayed in the title).
  { name: "b25-add-bare", width: 900, height: 640, crop: "#top", set: async (_app, page) => typeInAdd(page, "Fix the gate 12/1") },
  // F-3: a task Writer handed back with a question: how to answer it, over the notes (before: nothing said).
  { name: "b25-handed-back", width: 900, height: 640, env: TEST_ENV, extra: handedBackTask, set: async (_app, page, ids) => openTask(page, ids.extra) },
  // F-4: a very wide window, a task open: the column at about 100 characters, in the middle of the pane (before: 85, at its left).
  { name: "b25-wide-task", width: 2400, height: 1300, set: async (_app, page, ids) => openTask(page, ids.open) },
  // F-8: a task an agent finished three days ago: a date, never a bare weekday (before: "Sunday, 9:00 AM").
  {
    name: "b25-past-days",
    width: 900,
    height: 640,
    extra: finishedDaysAgo,
    set: async (_app, page, ids) => {
      await tab(page, "review");
      await openTask(page, ids.extra);
      await page.mouse.move(2, 2);
    },
  },
  // F-9: old copies of the notes folded under their first line (before: "The notes before, 55 characters").
  { name: "b25-folds", width: 900, height: 640, extra: notesChangedTask, set: async (_app, page, ids) => openTrail(page, ids.extra) },
  // F-25: Suggested agent's guess, the longest name the test agents give, whole (before: "Financial advisor (a…").
  { name: "b25-guess", width: 900, height: 640, env: TEST_ENV, extra: guessTask, crop: "#detail .edit-grid", set: async (_app, page, ids) => openTask(page, ids.extra) },
  // F-26: the waiting box in plain words, the task the run worked on in quote marks (before: "session S-1", "T-14", a chip like a text box).
  {
    name: "b25-waiting",
    width: 900,
    height: 640,
    extra: waitingTask,
    set: async (_app, page, ids) => {
      await tab(page, "review");
      await openTask(page, ids.extra);
    },
  },
  // F-2, a change to how the person works: a task an agent finished, open in Review: Looks good and Reopen at the top (before: Bring back).
  {
    name: "b25-review-finished",
    width: 900,
    height: 640,
    extra: agentFinishedTask,
    set: async (_app, page, ids) => {
      await tab(page, "review");
      await openTask(page, ids.extra);
    },
  },
  // F-5, a change to how the person works: the settings in a wide pane keep the one order, Defer until, Due, Repeat, Who, Suggested agent (before: Due beside Defer until, Repeat last).
  { name: "b25-fields-wide", width: 1600, height: 900, crop: "#detail .edit-grid", set: async (_app, page, ids) => openTask(page, ids.open) },
  { name: "b25-fields-usual", width: 900, height: 640, crop: "#detail .edit-grid", set: async (_app, page, ids) => openTask(page, ids.open) },
  // Batch 25 details: end
  // Batch 25 list: start
  // F-1, a change to how the person works: nine tasks past due, the one an agent handed back due last. Before: hidden under "N more". After: first in Past due.
  { name: "b25-list-handed-back", width: 900, height: 640, env: TEST_ENV, extra: handedBackLate, set: async (_app, page) => void (await tab(page, "tasks")) },
  // F-10: T on the open task, then Review. Before: the notice about it still over the list. After: gone.
  {
    name: "b25-list-notice-tab",
    width: 900,
    height: 640,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      await page.locator(`.row[data-task-id='${ids.open}']`).focus();
      await page.keyboard.press("t");
      await page.waitForSelector("#notice .notice-words");
      await tab(page, "review");
      await page.mouse.move(2, 2);
    },
  },
  // F-14: Review's rows, two waiting for the OK (one with no day) and two finished by agents, in the usual list and the widest.
  { name: "b25-list-review-rows", width: 900, height: 640, env: TEST_ENV, extra: reviewRows, set: async (_app, page) => void (await tab(page, "review")) },
  {
    name: "b25-list-review-rows-wide",
    width: 1600,
    height: 800,
    env: TEST_ENV,
    extra: reviewRows,
    set: async (_app, page) => {
      await tab(page, "review");
      await dragDivider(page, 1600);
      await page.mouse.move(2, 2);
    },
  },
  // F-15: Review with nothing in it.
  { name: "b25-list-review-empty", width: 900, height: 640, bare: true, set: async (_app, page) => void (await tab(page, "review")) },
  // F-17: a search started from Done.
  {
    name: "b25-list-search",
    width: 900,
    height: 640,
    set: async (_app, page) => {
      await tab(page, "done");
      await page.fill(".search-input", "lisbon");
      await page.waitForSelector(".group[data-group='found'] .row");
      await page.mouse.move(2, 2);
    },
  },
  // F-24: Show deferred, with a task put off past its due day.
  {
    name: "b25-list-deferred",
    width: 900,
    height: 640,
    extra: (store) => store.addTask(YOU, { title: "Fix the gate latch", due: day(-2), deferUntil: day(5) }).id,
    set: async (_app, page) => {
      await page.click(".show-deferred input");
      await settle(page);
      await page.mouse.move(2, 2);
    },
  },
  // F-20, a change to how the person works: Down Arrow on the Review tab. Before: the keys stay on the tab. After: on Review's first row.
  {
    name: "b25-list-review-down",
    width: 900,
    height: 640,
    env: TEST_ENV,
    extra: reviewRows,
    set: async (_app, page) => {
      await tab(page, "review");
      await page.mouse.move(2, 2);
      await page.locator(".tab[data-tab='review']").focus();
      await page.keyboard.press("ArrowDown");
      await settle(page);
    },
  },
  // Batch 25 list: end
  // Batch 25 fixes: start
  // R-8 (F-16): a file named alone on its line that is gone: muted, "not found" beside it, no button (before: plain text).
  { name: "b25-fixes-gone-file", width: 900, height: 640, env: linksHome, extra: goneFileTask, set: async (_app, page, ids) => openTask(page, ids.extra) },
  // Batch 25 fixes: end
  // Batch 26 Part A: start. The states the ten frictions Batch 25 left for later show in, before a fix.
  // B-5: an agent finished a task the person could see in Today. Before: its row just goes, with no
  // word.
  {
    name: "b26-agent-finished",
    width: 900,
    height: 640,
    extra: (store) => store.addTask(YOU, { title: "Order the birthday cake", due: day(0) }).id,
    set: async (_app, page, ids, store) => {
      await tab(page, "tasks");
      store.finishTask(AGENT, ids.extra, "Ordered it for Saturday.");
      await page.waitForSelector(`.row[data-task-id='${ids.extra}']`, { state: "detached" });
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  // B-5: an agent added a task due today. Before: it is there with nothing to say an agent put it there.
  {
    name: "b26-agent-added",
    width: 900,
    height: 640,
    set: async (_app, page, _ids, store) => {
      await tab(page, "tasks");
      const id = store.addTask(AGENT, { title: "Book the Porto hotel", due: day(0) }).id;
      await page.waitForSelector(`.row[data-task-id='${id}']`);
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  // B-3: the keys on a finished row in Review. Before: no key for Looks good or Reopen, only the buttons.
  {
    name: "b26-review-keys",
    width: 900,
    height: 640,
    env: TEST_ENV,
    extra: reviewRows,
    set: async (_app, page) => {
      await tab(page, "review");
      await keysOn(page, ".group[data-group='finished'] .row");
    },
  },
  // B-12: the smallest window with a task open, the list at its top. Before: rows of one and two lines mixed.
  {
    name: "b26-narrowest-list",
    width: 560,
    height: 400,
    env: TEST_ENV,
    extra: handedBackLate,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      await page.evaluate(() => (document.getElementById("view")!.scrollTop = 0));
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  // B-18: a row Writer's session works on, on the Agents side. Before: Show in Rex on the row cuts its title.
  {
    name: "b26-row-show-in-rex",
    width: 900,
    height: 640,
    env: TEST_ENV,
    extra: (store) => {
      const id = store.addTask(YOU, { title: "Summarise the school newsletter for the week", due: day(0) }).id;
      const { session } = store.startSession(YOU, id, "writer");
      store.setSessionPlace(YOU, session.id, "pane-1");
      return id;
    },
    set: async (_app, page) => {
      await page.click(".whose-option[data-whose='agents']");
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  // S-13: Repeat set to every week with no day picked, at the usual width and in the narrowest details. Before: no day shown as picked.
  { name: "b26-repeat-weekly", width: 900, height: 640, extra: weeklyNoDay, crop: "#detail .edit-grid", set: async (_app, page, ids) => openTask(page, ids.extra) },
  {
    name: "b26-repeat-weekly-narrow",
    width: 900,
    height: 640,
    extra: weeklyNoDay,
    crop: "#detail .edit-grid",
    set: async (_app, page, ids) => {
      await openTask(page, ids.extra);
      await dragDivider(page, 900);
    },
  },
  // S-14: a day it can't read in Due, cropped so a phone shows it. Before: the line under it takes two lines and moves the fields below.
  {
    name: "b26-bad-day",
    width: 900,
    height: 640,
    crop: "#detail .edit-grid",
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      const due = "#detail-fields input.edit-day[aria-label='Due']";
      await page.fill(due, "someday");
      await page.press(due, "Tab");
      await page.waitForSelector("#detail-fields .edit-day-bad:not([hidden])");
      await page.mouse.move(2, 2);
    },
  },
  // S-14: the same, then another task clicked. Before: what was typed is dropped, with no word.
  {
    name: "b26-bad-day-left",
    width: 900,
    height: 640,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      const due = "#detail-fields input.edit-day[aria-label='Due']";
      await page.fill(due, "someday");
      await page.press(due, "Tab");
      await page.waitForSelector("#detail-fields .edit-day-bad:not([hidden])");
      await page.click(`.row:not([data-task-id='${ids.open}']) .row-title`);
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  // S-20: Help's contents, cropped so a phone shows them. Before: in the accent with no underline, unlike links.
  {
    name: "b26-help-contents",
    width: 900,
    height: 640,
    crop: ".help-contents",
    set: async (app, page) => {
      const before = app.windows().length;
      await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("help")!.click());
      await settle(page);
      const windows = app.windows();
      return windows.length > before ? windows[windows.length - 1] : undefined;
    },
  },
  // Batch 29, item 3: Help's words for a newcomer, cropped so a phone shows them. A task's details (Suggested agent), and Agents (Rex, Settings, a hand-off).
  // Batch 40 review: Decisions, where an answer away from the Mac is described.
  ...(["details", "agents", "decisions"] as const).map((part) => ({
    name: `b29-help-${part}`,
    width: 900,
    height: 640,
    crop: `#help-${part} ~ ul`,
    set: async (app: ElectronApplication, page: Page) => {
      const before = app.windows().length;
      await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("help")!.click());
      await settle(page);
      const windows = app.windows();
      const help = windows.length > before ? windows[windows.length - 1] : undefined;
      await help?.evaluate((id) => document.getElementById(id)!.scrollIntoView(), `help-${part}`);
      return help;
    },
  })),
  // S-18: a done task's details, cropped to the top: "Done today" over the title, the fields still open.
  {
    name: "b26-done-top",
    width: 900,
    height: 640,
    crop: "#detail .edit-grid",
    set: async (_app, page, ids) => {
      await tab(page, "done");
      await openTask(page, ids.done);
      await page.mouse.move(2, 2);
    },
  },
  // B-20: the keys on a row, the list then scrolled until the row is all but under the bar. Before: its ring shows under the bar.
  {
    name: "b26-scrolled-focus",
    width: 900,
    height: 640,
    extra: longList,
    crop: "#view .view-bar",
    set: async (_app, page) => {
      await tab(page, "tasks");
      await keysOn(page, "#view .row");
      await page.evaluate(() => {
        const view = document.getElementById("view")!;
        const row = document.activeElement as HTMLElement;
        const bar = view.querySelector(".view-bar") as HTMLElement;
        view.scrollTop += row.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom - 3;
      });
      await settle(page);
    },
  },
  // Batch 26 Part A: end
  // Batch 26 review: start
  // A-6 (B-19): Review's finished rows, one by your session (no agent's colour, an edge of its own) beside Writer's.
  {
    name: "b26-review-your-session",
    width: 900,
    height: 640,
    env: TEST_ENV,
    extra: reviewRows,
    crop: "#view .group[data-group='finished']",
    set: async (_app, page) => {
      await tab(page, "review");
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  // A-5 (B-3): Shift-Command-L on a finished row in Review: Looks good pressed, its notice, the keys on the next row.
  {
    name: "b26-review-key-pressed",
    width: 900,
    height: 640,
    env: TEST_ENV,
    extra: reviewRows,
    set: async (_app, page) => {
      await tab(page, "review");
      await keysOn(page, ".group[data-group='finished'] .row");
      await page.keyboard.press("Shift+Meta+KeyL");
      await page.waitForSelector("#notice .notice-words");
      await settle(page);
    },
  },
  // A-5: the same key on a task not in Review: it says what the keys are for.
  {
    name: "b26-review-key-elsewhere",
    width: 900,
    height: 640,
    set: async (_app, page) => {
      await tab(page, "tasks");
      await keysOn(page, "#view .row");
      await page.keyboard.press("Shift+Meta+KeyL");
      await page.waitForSelector("#notice .notice-words");
      await settle(page);
    },
  },
  // Batch 26 review: end
  // Batch 26 details: start
  // A-2 (S-18): a done task that held every setting: "Done" said once, and each setting a plain fact.
  {
    name: "b26-details-done-facts",
    width: 900,
    height: 640,
    env: TEST_ENV,
    extra: doneWithEverything,
    set: async (_app, page, ids) => {
      await tab(page, "done");
      await openTask(page, ids.extra);
      await page.mouse.move(2, 2);
    },
  },
  // A-2: the same task in the narrowest details, one setting a line.
  {
    name: "b26-details-done-narrow",
    width: 560,
    height: 640,
    env: TEST_ENV,
    extra: doneWithEverything,
    set: async (_app, page, ids) => {
      await tab(page, "done");
      await openTask(page, ids.extra);
      await page.mouse.move(2, 2);
    },
  },
  // A-4 (S-14): a day it can't read typed in Due, another task clicked, then this one opened again: what was typed waits, marked.
  {
    name: "b26-details-bad-day-back",
    width: 900,
    height: 640,
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      const due = "#detail-fields input.edit-day[aria-label='Due']";
      await page.fill(due, "someday soon");
      await page.click(`.row:not([data-task-id='${ids.open}']) .row-title`);
      await settle(page);
      await openTask(page, ids.open);
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  // A-4: the same line in the narrowest details, beside Due's name.
  {
    name: "b26-details-bad-day-narrow",
    width: 560,
    height: 640,
    crop: "#detail .edit-grid",
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      const due = "#detail-fields input.edit-day[aria-label='Due']";
      await page.fill(due, "someday soon");
      await page.press(due, "Tab");
      await page.waitForSelector("#detail-fields .edit-day-bad:not([hidden])");
      await page.mouse.move(2, 2);
    },
  },
  // A-8 (S-13): Repeat set to every week in the window, cropped so a phone shows it: the due day's weekday picked.
  {
    name: "b26-details-repeat-week",
    width: 900,
    height: 640,
    crop: "#detail .edit-grid",
    set: async (_app, page, ids) => {
      await openTask(page, ids.open);
      await page.locator("#detail-fields").getByLabel("Repeat").selectOption("week");
      await page.waitForSelector("#detail-fields .edit-repeat-day[aria-pressed='true']");
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  // Batch 26 details: end
  // Batch 26 list: start
  // A-1: Trainer's session added two tasks due today: one notice for both, and each row marked New.
  {
    name: "b26-list-agent-added",
    width: 900,
    height: 640,
    env: TEST_ENV,
    extra: (store) => store.addTask(YOU, { title: "Plan next week's training block", due: day(1) }).id,
    set: async (_app, page, ids, store) => {
      await tab(page, "tasks");
      const trainer: Actor = { kind: "started session", via: "connector", session: store.startSession(YOU, ids.extra, "trainer").session };
      store.addTask(trainer, { title: "Book the Porto hotel", due: day(0) });
      const last = store.addTask(trainer, { title: "Book the Porto flights", due: day(0) }).id;
      await page.waitForSelector(`.row[data-task-id='${last}'] .row-new`);
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  // A-1: an agent finished a task the person could see in Today: the notice says it left, and that it is in Review.
  {
    name: "b26-list-agent-finished",
    width: 900,
    height: 640,
    extra: (store) => store.addTask(YOU, { title: "Order the birthday cake", due: day(0) }).id,
    set: async (_app, page, ids, store) => {
      await tab(page, "tasks");
      store.finishTask(AGENT, ids.extra, "Ordered it for Saturday.");
      await page.waitForSelector(`.row[data-task-id='${ids.extra}']`, { state: "detached" });
      await page.waitForFunction(() => document.getElementById("notice")!.textContent !== "");
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  // A-3: a row Writer's session works on, on the Agents side, the pointer on it: Show in Rex over the end of its title.
  {
    name: "b26-list-show-in-rex-pointed",
    width: 900,
    height: 640,
    env: TEST_ENV,
    extra: (store) => {
      const id = store.addTask(YOU, { title: "Summarise the school newsletter for the week", due: day(0) }).id;
      const { session } = store.startSession(YOU, id, "writer");
      store.setSessionPlace(YOU, session.id, "pane-1");
      return id;
    },
    set: async (_app, page, ids) => {
      await page.click(".whose-option[data-whose='agents']");
      await settle(page);
      await page.hover(`.row[data-task-id='${ids.extra}'] .row-title`, { position: { x: 20, y: 8 } });
      await settle(page);
    },
  },
  // Batch 26 list: end
  // Batch 26 fix: start
  // Review R-2: the narrowest list (560, a task open), the pointer on the working row's title: Show in Rex on the quiet words' line, under the whole title.
  {
    name: "b26-fix-narrow-show-in-rex",
    width: 560,
    height: 640,
    env: TEST_ENV,
    extra: (store) => {
      const id = store.addTask(YOU, { title: "Summarise the school newsletter for the week", due: day(0) }).id;
      const { session } = store.startSession(YOU, id, "writer");
      store.setSessionPlace(YOU, session.id, "pane-1");
      return id;
    },
    set: async (_app, page, ids) => {
      await page.click(".whose-option[data-whose='agents']");
      await page.click(`.row[data-task-id='${ids.extra}'] .row-title`);
      await settle(page);
      await page.hover(`.row[data-task-id='${ids.extra}'] .row-title`, { position: { x: 20, y: 8 } });
      await settle(page);
    },
  },
  // Batch 26 fix: end
  // Batch 34: Settings' Reminders part with two made-up lists picked, and a
  // reminder waiting for the person's OK in Review, its row and opened. The
  // stand-in for Reminders, never the real one; the reminders come from a run
  // nobody watched, made once the window is open.
  {
    name: "b34-settings-reminders",
    width: 900,
    height: 640,
    env: (t) => remindersStandIn(t, { access: "allowed", lists: ["Errands", "Family", "Groceries"] }).env,
    set: async (app, _page, _ids, store) => {
      writeChosenLists(dirname(store.file), { personal: { id: "list-1", name: "Errands" }, shared: { id: "list-2", name: "Family" } });
      const settings = await openSettingsWindow(app);
      await settings.waitForFunction(() => document.getElementById("reminders")!.hasAttribute("data-drawn"));
      await settle(settings);
      await settings.mouse.move(2, 2);
      return settings;
    },
  },
  // Batch 38: Settings' hand-offs row in its four states, and Brega's own with
  // the heartbeat's job switched on after it. A made-up home, a made-up
  // installed app and the stand-in launchctl: never the real ones.
  ...(["none", "own", "heartbeat", "other", "aside"] as const).map((state) => ({
    name: `b38-settings-scheduler-${state}`,
    width: 900,
    height: 640,
    env: (t: TestContext) => schedulerHome(t, state),
    set: async (app: ElectronApplication, _page: Page, _ids: Ids, store: Store) => {
      if (state === "other") markHandoffsRan(dirname(store.file));
      const settings = await openSettingsWindow(app);
      await settings.waitForFunction(() => document.getElementById("scheduler")!.hasAttribute("data-state") && document.getElementById("reminders")!.hasAttribute("data-drawn"));
      await settle(settings);
      await settings.mouse.move(2, 2);
      return settings;
    },
  })),
  {
    name: "b34-review-reminder",
    width: 900,
    height: 640,
    env: (t) => remindersStandIn(t, { access: "allowed", lists: ["Errands", "Family"] }).env,
    extra: waitingTask,
    set: async (_app, page, ids, store) => {
      await waitingReminders34(store, ids.extra);
      await tab(page, "review");
      await page.waitForSelector(".row[data-reminder-id]");
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  {
    name: "b34-review-reminder-open",
    width: 900,
    height: 640,
    env: (t) => remindersStandIn(t, { access: "allowed", lists: ["Errands", "Family"] }).env,
    extra: waitingTask,
    set: async (_app, page, ids, store) => {
      const cake = await waitingReminders34(store, ids.extra);
      await tab(page, "review");
      await page.click(`.row[data-reminder-id='${cake}'] .row-title`);
      await page.waitForSelector("#detail-reminder .reminder-open");
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  // Batch 36: the Decisions tab, one decision open, light then dark; then just after "OK, go with this".
  {
    name: "b36-decisions-open",
    width: 1180,
    height: 960,
    env: decisionsHome,
    extra: decisions36,
    set: async (_app, page, ids) => {
      await tab(page, "decisions");
      await page.click(`.row[data-decision-id='${ids.extra}'] .row-title`);
      await page.waitForSelector("#detail-decision .decision-open .open-button");
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  {
    name: "b36-decisions-answered",
    width: 1180,
    height: 960,
    env: decisionsHome,
    extra: decisions36,
    set: async (_app, page, ids) => {
      await tab(page, "decisions");
      await page.click(`.row[data-decision-id='${ids.extra}'] .row-title`);
      await page.waitForSelector("#detail-decision .decision-answer");
      await page.click("#detail-decision .decision-answer.primary");
      await page.waitForSelector("#detail-decision .decision-answer-box");
      await page.waitForSelector("#notice .notice-undo");
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
  // Batch 40's read (review/batch-40/reader.md, B40-9): a waiting reminder open in the smallest window (560 by 400).
  {
    name: "b40-reminder-smallest",
    width: 560,
    height: 400,
    env: (t) => remindersStandIn(t, { access: "allowed", lists: ["Errands", "Family"] }).env,
    extra: waitingTask,
    set: async (_app, page, ids, store) => {
      const cake = await waitingReminders34(store, ids.extra);
      await tab(page, "review");
      await page.click(`.row[data-reminder-id='${cake}'] .row-title`);
      await page.waitForSelector("#detail-reminder .reminder-open");
      await page.mouse.move(2, 2);
      await settle(page);
    },
  },
];

/**
 * Batch 34: both lists picked, and three reminders a run nobody watched
 * asked for, from the session that made the waiting task: one for tomorrow
 * with a note, one whose time passed while it waited, and one for the shared
 * list. Gives the first one's number.
 */
async function waitingReminders34(store: Store, waitingId: number): Promise<number> {
  writeChosenLists(dirname(store.file), { personal: { id: "list-1", name: "Errands" }, shared: { id: "list-2", name: "Family" } });
  const origin = store.getTask(YOU, waitingId).origin;
  const session = store.sessions(YOU, { limit: 10 }).find((s) => s.id === origin.sessionId)!;
  const run: Actor = { kind: "started session", via: "connector", session };
  const cake = await waitingReminder(store, run, "personal", { title: "Pick up the birthday cake", note: "From the bakery on Main Street. Ask for the one with blue icing; it is paid already.", day: day(1), time: "17:00" });
  await waitingReminder(store, run, "personal", { title: "Take the bins out", day: day(-1), time: "08:00" });
  await waitingReminder(store, run, "shared", { title: "Pool closes early on Friday", day: day(3) });
  return cake.id;
}

/** Batch 26 details, A-2: a done task that held a defer day, a due day, a weekly repeat, Who and Suggested agent. */
function doneWithEverything(store: Store): number {
  const id = store.addTask(YOU, {
    title: "Draft the newsletter intro",
    deferUntil: day(-3),
    due: day(-1),
    repeat: { every: "week", interval: 2, weekdays: ["mon", "thu"] },
    who: "writer",
    suggestedAgent: "trainer",
  }).id;
  store.finishTask(YOU, id, "Sent to the editor.");
  return id;
}

/** Batch 26, S-13: a task set to come back every week, with no day picked. */
function weeklyNoDay(store: Store): number {
  return store.addTask(YOU, { title: "Water the plants", due: day(0), repeat: { every: "week", interval: 1, weekdays: null } }).id;
}

/** Batch 25 fixes, R-8: notes naming a file that is there and, each alone on its line, one that is gone. */
function goneFileTask(store: Store): number {
  const notes = ["Compare this year's lease with last year's.", "", "~/Documents/lease-renewal.md", "~/Documents/lease-2024.md", "", "Ask about the parking spot."].join("\n");
  return store.addTask(YOU, { title: "Compare the two leases", due: day(0), notes }).id;
}

/** Batch 25 words: the stand-ins for Rex and Claude Code of the scene running now, Claude Code waiting at its prompt. */
let b25WordsStand: ReturnType<typeof standIns> | null = null;
function b25WordsStandIns(t: TestContext): ReturnType<typeof standIns> {
  b25WordsStand = standIns(t);
  b25WordsStand.claudeMode("wait");
  return b25WordsStand;
}

/** Batch 25 words: the task open, its agent started with Start, Show in Rex in its place. */
async function b25WordsStarted(page: Page, id: number): Promise<void> {
  await openTask(page, id);
  await page.click("#detail-start .start-button");
  await page.waitForSelector("#detail-start .start-show", { timeout: 10_000 });
}

/** Batch 25 details: something typed in Add a task, with the hint it gives, if any. */
async function typeInAdd(page: Page, words: string) {
  await page.focus(".quick-add-input");
  await page.fill(".quick-add-input", words);
  await page.waitForSelector(".quick-add-hint:not([hidden])", { timeout: 1_000 }).catch(() => undefined);
  await page.evaluate(() => (document.documentElement.style.caretColor = "transparent"));
  await settle(page);
}

/** Batch 25 details: a task an agent finished three days ago (F-8). */
function finishedDaysAgo(store: Store): number {
  const then = openStore(store.file, { now: () => new Date(Date.now() - 3 * 86_400_000) });
  try {
    const id = then.addTask(AGENT, { title: "Compare three standing desks", due: day(-3) }).id;
    then.finishTask(AGENT, id, "Compared all three. The second is the best value for a garage office.");
    return id;
  } finally {
    then.close();
  }
}

/** Batch 25 details: a task whose words match the financial advisor, so Suggested agent shows it as a guess (F-25). */
function guessTask(store: Store): number {
  return store.addTask(YOU, { title: "Sort out the retirement savings budget and taxes", due: day(0) }).id;
}

/** Batch 25 list, F-1: eight more tasks past due, then one due yesterday that Writer handed back with a question. */
function handedBackLate(store: Store): number {
  for (let i = 0; i < 7; i++) store.addTask(YOU, { title: ["Send the signed lease back", "Cancel the trial streaming plan", "File the expense report", "Get the tax documents together", "Order the replacement filter", "Confirm the plumber", "Submit the HSA receipts"][i]!, due: day(-9 + i) });
  const id = store.addTask(YOU, { title: "Rebalance the IRA", due: day(-1) }).id;
  const { session } = store.startSession(YOU, id, "writer");
  store.handBack({ kind: "started session", via: "connector", session }, id, "Do you want to sell in the IRA, or move new money only?");
  store.endSession(YOU, session.id);
  return id;
}

/** Batch 25 list, F-14: two tasks waiting for the OK (one with no day) and one Writer finished, beside the one an agent finished in every scene. */
function reviewRows(store: Store): number {
  const first = waitingTask(store);
  const inbox = store.addTask(YOU, { title: "Sort the inbox again" });
  store.handOff(YOU, inbox.id, "claude");
  const { session } = store.startSession(HANDOFF_STARTER, inbox.id, "claude", { handoff: true });
  store.addTask({ kind: "started session", via: "connector", session }, { title: "Move the cash fund to the money market" });
  const id = store.addTask(YOU, { title: "Plan next week's training block", due: day(0) }).id;
  const writer = store.startSession(YOU, id, "writer").session;
  store.finishTask({ kind: "started session", via: "connector", session: writer }, id, "Three sessions planned: squat, bench and deadlift days.");
  return first;
}

/** Batch 24: a made-up trip whose notes grew over five sittings, so the trail holds four old copies. */
function notesChangedTask(store: Store): number {
  const lines = [
    "Flights: TAP from Boston on the 12th, back on the 20th.",
    "Hotel: the one near Alfama, three nights, then Porto.",
    "Train to Porto on the 15th, the morning one.",
    "Ask Dana for the restaurant list she made last year.",
    "Book the Sintra day trip before the weekend.",
  ];
  const id = store.addTask(YOU, { title: "Pack for the Lisbon trip", due: day(0), notes: lines[0]! }).id;
  for (let n = 2; n <= lines.length; n++) store.updateTask(YOU, id, { notes: lines.slice(0, n).join("\n") });
  return id;
}

/** The task open, with its trail scrolled into sight. */
async function openTrail(page: Page, id: number) {
  await openTask(page, id);
  await trailInSight(page);
}

/** The open task's trail scrolled into sight, the pointer out of the way. */
async function trailInSight(page: Page) {
  await page.waitForSelector("#detail-trail .trail-line");
  await page.evaluate(() => document.getElementById("detail-trail")!.scrollIntoView({ block: "start" }));
  await page.mouse.move(2, 2);
  await settle(page);
}

/** Batch 38: a made-up home, installed app and launchctl for Settings' hand-offs row, set up as `state` needs. */
function schedulerHome(t: TestContext, state: "none" | "own" | "heartbeat" | "other" | "aside"): Record<string, string> {
  const standIn = launchctlStandIn(t);
  const app = madeUpApp(t);
  if (state === "own" || state === "aside") {
    mkdirSync(standIn.agents, { recursive: true });
    writeFileSync(join(standIn.agents, `${OWN_LABEL}.plist`), ownPlist(app.command));
  }
  if (state === "heartbeat" || state === "aside") {
    heartbeatHome(join(standIn.home, ".heartbeat"), true);
    heartbeatTimer(standIn.home, "com.someone.heartbeat", join(standIn.home, ".heartbeat"));
  }
  return { ...standIn.env, TASKS_APPS_DIR: app.apps };
}

/** Batch 19: a made-up home with a folder to work in and a place kept from agents, for Settings. */
function settingsHome(t: TestContext): Record<string, string> {
  const root = mkdtempSync(join(tmpdir(), SCRATCH_PREFIX));
  t.after(() => removeQuietly(root));
  for (const folder of ["Projects", ".ssh", ".config/git"]) mkdirSync(join(root, "home", folder), { recursive: true });
  return { HOME: join(root, "home") };
}

/** Batch 19: Settings, from the menu, with its words in. */
async function openSettingsWindow(app: ElectronApplication): Promise<Page> {
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("settings")!.click());
  let settings: Page | undefined;
  for (let i = 0; i < 100 && !settings; i++) {
    settings = app.windows().find((w) => w.url().endsWith("/settings.html"));
    if (!settings) await new Promise((resolve) => setTimeout(resolve, 50));
  }
  await settings!.waitForFunction(() => document.getElementById("work-note")!.textContent !== "");
  return settings!;
}

/** Batch 19: the folder picker stood in to give a folder in the made-up home, then Choose clicked. */
async function pickAndChoose(app: ElectronApplication, settings: Page, folder: string): Promise<void> {
  await app.evaluate(({ dialog }, name) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [`${process.env.HOME}/${name}`] })) as typeof dialog.showOpenDialog;
  }, folder);
  await settings.click("#work-choose");
  await settle(settings);
  await settings.mouse.move(2, 2);
}

/** Batch 15: a task Trainer's session stopped on before it was done, with its note, and words that match no agent (item 1). */
function shoesTask(store: Store): number {
  const id = store.addTask(YOU, { title: "Pick a new pair of running shoes", due: day(0) }).id;
  const { session } = store.startSession(YOU, id, "trainer");
  store.setSessionPlace(YOU, session.id, "pane-1");
  store.addTrailLine({ kind: "started session", via: "connector", session }, id, "Narrowed it to two pairs; the fit is your call.");
  store.endSession(YOU, session.id);
  return id;
}

/** Tasks done and dropped on earlier days, as Done shows them (Batch 12, item 5): yesterday, this week, and two days more than a week ago. */
function doneDays(store: Store): number {
  let last = 0;
  const on = (daysAgo: number, title: string, how: "done" | "dropped", who: Actor = YOU) => {
    const then = openStore(store.file, { now: () => new Date(Date.now() - daysAgo * 86_400_000) });
    try {
      last = then.addTask(YOU, { title }).id;
      if (how === "done") then.finishTask(who, last);
      else then.dropTask(who, last);
    } finally {
      then.close();
    }
  };
  on(1, "Send the invoice to the client", "done");
  on(1, "Book the car service", "done", AGENT);
  on(2, "Cancel the old phone plan", "dropped");
  on(4, "Renew the domain name", "done");
  on(9, "Fix the garden tap", "done");
  on(30, "Do the tax return", "done");
  return last;
}

/** Batch 13: a task whose Who names an agent this Mac doesn't have (L-4). */
function missingAgentTask(store: Store): number {
  return store.addTask(YOU, { title: "Draft the speech for the wedding", due: day(0), who: "ghostwriter" }).id;
}

/** Batch 13: a task whose words once drew the wrong guess (L-3). */
function plantsTask(store: Store): number {
  return store.addTask(YOU, { title: "Water the plants", due: day(0) }).id;
}

/** Writer's session on the task in same-task-typed-over. */
let writerOnIt: SessionRecord | null = null;

/** The keys on what `selector` finds, as from the keyboard, with the pointer out of the way. */
async function keysOn(page: Page, selector: string) {
  await page.mouse.move(2, 2);
  await page.keyboard.press("Tab");
  await page.locator(selector).first().evaluate((el: HTMLElement) => el.focus());
  // The caret blinks: hidden, so the pictures don't depend on when they are taken.
  await page.evaluate(() => (document.documentElement.style.caretColor = "transparent"));
  await settle(page);
}

/** Batch 17, item 1: a long history of one errand. The oldest match is past due, 240 are done, and four open ones were made last. */
function permitHistory(store: Store): number {
  const first = store.addTask(YOU, { title: "Renew the parking permit", due: day(-4) }).id;
  for (let i = 1; i <= 240; i++) store.finishTask(YOU, store.addTask(YOU, { title: `Permit sticker for visitor ${i}` }).id);
  store.addTask(YOU, { title: "Pay the permit fee", due: day(0) });
  store.addTask(YOU, { title: "Ask the council about the permit zone", due: day(1) });
  store.addTask(YOU, { title: "Scan the old permit for the files", due: null });
  store.addTask(YOU, { title: "Print the visitor permit for the weekend", due: day(3) });
  return first;
}

/** The home error-link-gone made, so its scene can take the file away. */
let goneHome: Record<string, string> = {};

/** Thirty more tasks over every group, so the list runs past the window: Today stops at seven with its "more" line. */
function longList(store: Store): number {
  let last = 0;
  const titles = ["Water the plants", "Check the smoke alarms", "Renew the gym membership", "Sort the receipts", "Clean out the fridge", "Answer the survey"];
  for (let i = 0; i < 30; i++) {
    const offset = [0, 0, 1, 3, 9][i % 5]!;
    last = store.addTask(YOU, { title: `${titles[i % titles.length]} (${i + 1})`, due: i % 7 === 6 ? null : day(offset) }).id;
  }
  return last;
}

/** Drag the divider to x, as far as it goes. */
async function dragDivider(page: Page, x: number) {
  const box = (await page.locator("#divider").boundingBox())!;
  await page.mouse.move(box.x, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await settle(page);
}

const only = process.env.PICTURES_ONLY?.split(",");

for (const scene of SCENES) {
  if (only && !only.includes(scene.name)) continue;
  test(scene.name, { skip: !OUT && "set PICTURES_DIR to the folder for the pictures" }, async (t) => {
    mkdirSync(OUT!, { recursive: true });
    let ids: Ids = { open: 0, done: 0, extra: 0 };
    const { app, page, store } = await launchApp(t, {
      env: typeof scene.env === "function" ? scene.env(t) : scene.env,
      prepare: (store) => {
        ids = scene.bare ? { open: 0, done: 0, extra: 0 } : { ...fill(store), extra: 0 };
        if (scene.extra) ids.extra = scene.extra(store);
      },
    });
    await page.waitForSelector("#view section.group", { state: "attached" });
    await size(app, scene.width, scene.height);
    await settle(page);
    const target = (await scene.set(app, page, ids, store, t)) ?? page;
    for (const dark of [false, true]) {
      await scheme(app, dark);
      // A hidden window doesn't always hear the theme change, so the page is told too.
      for (const shown of new Set([page, target])) await shown.emulateMedia({ colorScheme: dark ? "dark" : "light" });
      await settle(target);
      const path = join(OUT!, `${scene.name}-${dark ? "dark" : "light"}.png`);
      const box = scene.crop ? await target.locator(scene.crop).first().boundingBox() : null;
      if (scene.crop && box === null) throw new Error(`${scene.name}: nothing to crop to at ${scene.crop}`);
      await target.screenshot({ path, clip: box ? { x: Math.max(0, box.x - 16), y: Math.max(0, box.y - 16), width: box.width + 32, height: box.height + 32 } : undefined });
    }
  });
}

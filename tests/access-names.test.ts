// Batch 11, item 3 (findings G-6, G-15 and G-18; access review A-1, A-5,
// A-7, A-8): what VoiceOver is given for each control, read from Chromium's
// accessibility tree through the test driver (helpers/access-tree.ts).
// VoiceOver itself is never turned on.
//
// In each main state (the list, an open task with every setting and a link,
// an agent working on a task, Review with a task and a reminder (Batch 34) waiting
// for the person's OK and tasks agents finished, the reminder opened, Done with a dropped task, Help, and Settings), every control,
// field, row, group and tab has a role and a name, no two in one place share
// a name, and no tooltip only repeats a name. Then what G-6 asks of the
// rows: each named by its task, the open one marked, each row control naming
// its task, the dropped mark a button, and counts read with a word. Batch 36
// adds the Decisions tab: its rows, and a decision opened with its answer
// buttons, a file's button and the box for the person's words.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { addDays, today as todayOf, type Store } from "../src/store/index.ts";
import { MIN_DETAIL } from "../src/renderer/shell/divider.ts";
import { axTree, nameProblems, nodeFor, type AxNode } from "./helpers/access-tree.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { unwatchedRun } from "./security-window-helpers.ts";
import { chooseMenu, rowOf } from "./window-edit-helpers.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";
import { launchWithReminders, waitingReminder } from "./helpers/waiting-reminders.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";
import { ask, asking } from "./helpers/decisions.ts";

const TODAY = todayOf(new Date());

interface Ids {
  every: number;
  running: number;
  waiting: number;
  finished: number;
  dropped: number;
  late: number;
  /** The run nobody watched that made the waiting task: it asks for a reminder too (Batch 34). */
  run: Parameters<Store["addTask"]>[0];
  /** A decision waiting for the person's answer, with a page (Batch 36). */
  decision: number;
}

/** A day's list with one of everything a row can show. */
function fill(store: Store): Ids {
  const add = (title: string, due: string | null, more: Parameters<Store["addTask"]>[1] = { title }) => store.addTask(YOU, { ...more, title, due }).id;
  const late = add("Renew the car registration", addDays(TODAY, -2));
  add("Reply to Dana about the offsite dates", addDays(TODAY, -1));
  // More than seven today, so the group has an "N more" line.
  for (const title of ["Book a physio appointment", "Order more coffee beans", "Write the weekly update", "Call the bank", "Water the plants", "Pay the rent", "Book the vet"]) add(title, TODAY);
  add("Stretch for ten minutes", TODAY, { title: "", repeat: { every: "week", interval: 1, weekdays: ["mon", "wed", "fri"] } });
  add("Plan the Lisbon trip", addDays(TODAY, 1));
  add("Read the chapter on habits", null);
  // Every setting, and a link alone on its line: deferred, so Show deferred shows it.
  const every = add("Review the new lease spec", addDays(TODAY, 3), {
    title: "",
    deferUntil: addDays(TODAY, 1),
    repeat: { every: "week", interval: 2, weekdays: ["tue"] },
    who: "writer",
    suggestedAgent: "trainer",
    notes: "Read it before Friday.\nhttps://example.com/lease/overview",
  });
  const running = add("Draft the blog intro", TODAY);
  const { session } = store.startSession(YOU, running, "writer");
  store.setSessionPlace(YOU, session.id, "pane-1");
  const handed = add("Plan next week's training block", TODAY);
  store.handOff(YOU, handed, "trainer", new Date(Date.now() + 86_400_000));

  const done = add("Pay the electricity bill", addDays(TODAY, -1));
  store.finishTask(YOU, done, "Paid online.");
  const dropped = add("Return the library books", addDays(TODAY, -3));
  store.dropTask(YOU, dropped);
  const finished = store.addTask(OWN, { title: "Summarise this week's reading notes", due: TODAY }).id;
  store.finishTask(OWN, finished, "Wrote the summary into the weekly update draft.");
  const other = store.addTask(OWN, { title: "Compare three standing desks", due: TODAY }).id;
  store.finishTask(OWN, other, "The second is the best value.");
  const { run } = unwatchedRun(store);
  const waiting = store.addTask(run, { title: "Renew both passports before March", due: addDays(TODAY, 3) }).id;
  const decision = ask(store, asking("Home office", "Buy the second standing desk now?", { files: ["https://example.com/desks"] })).id;
  return { every, running, waiting, finished, dropped, late, run, decision };
}

/** The problems in the tree as it is now, after the window has settled. */
async function problemsIn(page: Page, state: string): Promise<{ nodes: AxNode[]; problems: string[] }> {
  await page.waitForTimeout(150);
  const nodes = await axTree(page);
  return { nodes, problems: nameProblems(nodes).map((p) => `${state}: ${p}`) };
}

/** The names of the tree's nodes with this role. */
const named = (nodes: AxNode[], role: string) => nodes.filter((n) => n.role === role).map((n) => n.name);

async function openRow(page: Page, id: number): Promise<void> {
  await rowOf(page, id).locator(".row-title").click();
  await page.locator(`#detail-fields .edit[data-task-id="${id}"]`).waitFor({ state: "attached", timeout: 5_000 });
}

test("every control, field, row, group and tab in each main state has a role and a name, and none shares its name with another in its place", async (t) => {
  let ids: Ids | null = null;
  let reminder = 0;
  const { app, page } = await launchWithReminders(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (store) => void (ids = fill(store)),
    reminders: async (store) => void (reminder = (await waitingReminder(store, ids!.run, "personal", { title: "Pick up the cake", note: "From the bakery.", day: addDays(TODAY, 1), time: "17:00" })).id),
  });
  const id = ids!;
  await firstDrawn(page);
  // All, with deferred tasks shown: every kind of row the Tasks tab has.
  await page.click(".whose-option[data-whose='all']");
  await page.click(".show-deferred input");
  await waitForScreen(page, (s) => s.whose === "all" && s.showDeferred === true, "All, with deferred tasks");
  // Upcoming opened (the task with every setting is there), Tomorrow left closed: both kinds of heading.
  await page.click(".group[data-group='upcoming'] .group-heading");
  const problems: string[] = [];

  // The list, nothing open, the keys on a row.
  await page.keyboard.press("ArrowDown");
  const list = await problemsIn(page, "the list");
  problems.push(...list.problems);

  // An open task with every setting, its notes read with their link, and the link's button.
  await openRow(page, id.every);
  await page.locator("#detail-fields .edit-notes-read").waitFor({ state: "attached", timeout: 5_000 });
  const open = await problemsIn(page, "an open task");
  problems.push(...open.problems);

  // An agent working on a task: Show in Rex on its row and in its details.
  await openRow(page, id.running);
  await page.locator("#detail-start .start-show").waitFor({ state: "attached", timeout: 5_000 });
  const running = await problemsIn(page, "an agent working");
  problems.push(...running.problems);

  // Review: a task waiting for the person's OK, and two finished by agents (Clear all).
  await page.keyboard.press("Escape");
  await page.click(".tab[data-tab='review']");
  await waitForScreen(page, (s) => s.tab === "review", "Review");
  await page.locator(".row[data-task-id] .row-dismiss").waitFor({ state: "attached" });
  const review = await problemsIn(page, "Review");
  problems.push(...review.problems);
  // A reminder waiting for the person's OK, opened (Batch 34).
  await page.locator(`.row[data-reminder-id="${reminder}"] .row-title`).click();
  await page.locator("#detail-reminder .waiting-approve").waitFor({ state: "visible", timeout: 5_000 });
  problems.push(...(await problemsIn(page, "Review, a reminder open")).problems);
  await page.keyboard.press("Escape");

  // The Decisions tab (Batch 36): its rows, then one open with its file's button, its answer buttons and the box.
  await page.click(".tab[data-tab='decisions']");
  await waitForScreen(page, (s) => s.tab === "decisions", "Decisions");
  await page.locator(`.row[data-decision-id="${id.decision}"] .row-title`).click();
  await page.locator("#detail-decision .decision-answer").first().waitFor({ state: "visible", timeout: 5_000 });
  problems.push(...(await problemsIn(page, "Decisions, one open")).problems);
  await page.keyboard.press("Escape");

  // Done, with a dropped task and a done one.
  await page.click(".tab[data-tab='done']");
  await waitForScreen(page, (s) => s.tab === "done", "Done");
  const done = await problemsIn(page, "Done");
  problems.push(...done.problems);

  // Help, in its own window.
  const [help] = await Promise.all([app.waitForEvent("window"), chooseMenu(app, "help")]);
  await help.locator("h1").waitFor({ state: "attached" });
  problems.push(...(await problemsIn(help, "Help")).problems);
  // Settings, in its own window (Batch 19, item 2).
  await chooseMenu(app, "settings");
  const settings = await eventually(() => app.windows().find((w) => w.url().endsWith("/settings.html")), 5_000, "Settings");
  await settings!.waitForFunction(() => document.getElementById("work-note")!.textContent !== "");
  problems.push(...(await problemsIn(settings!, "Settings")).problems);

  assert.deepEqual(problems, []);
});

test("a row is named by its task, the open one is marked, and each control on a row says which task it is for", async (t) => {
  let ids: Ids | null = null;
  let reminder = 0;
  const { page } = await launchWithReminders(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (store) => void (ids = fill(store)),
    reminders: async (store) => void (reminder = (await waitingReminder(store, ids!.run, "shared", { title: "Pool closes early", day: addDays(TODAY, 2) })).id),
  });
  const id = ids!;
  await firstDrawn(page);
  await page.click(".whose-option[data-whose='all']");
  await waitForScreen(page, (s) => s.whose === "all", "All");
  await openRow(page, id.late);
  await eventually(() => page.evaluate(() => document.querySelector(".row[aria-current]") !== null), 5_000, "the open row to be marked");
  let nodes = await axTree(page);

  // The row: its title, then its day, as a person reads it. Never "Done" first.
  const row = await nodeFor(page, nodes, `.row[data-task-id="${id.late}"]`);
  assert.ok(row, "the row is in the tree");
  assert.ok(row.name.startsWith("Renew the car registration, "), `named by its task first (${row.name})`);
  assert.match(row.name, /due /, "and its day");
  const rows = nodes.filter((n) => n.role === "listitem" && n.props.focusable === true);
  assert.ok(rows.length >= 9, `every row in sight can take the keys (${rows.map((r) => r.name).join(" | ")})`);
  assert.deepEqual(rows.filter((n) => /^(Mark )?done\b/i.test(n.name)).map((n) => n.name), [], "no row's name starts with Done");
  // The open row, and only it, is marked for VoiceOver (aria-current, which Chromium gives the Mac as AXARIACurrent).
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".row[aria-current='true']")].map((r) => Number(r.dataset.taskId))), [id.late]);

  // The tick box names its task.
  const box = await nodeFor(page, nodes, `.row[data-task-id="${id.late}"] .row-done`);
  assert.equal(box?.role, "checkbox");
  assert.equal(box?.name, "Mark done, Renew the car registration");

  // An agent working: Show in Rex on its row names the task.
  const rex = await nodeFor(page, nodes, `.row[data-task-id="${id.running}"] .row-rex`);
  assert.equal(rex?.name, "Show in Rex, Draft the blog intro");
  assert.match((await nodeFor(page, nodes, `.row[data-task-id="${id.running}"]`))!.name, /^Draft the blog intro, Writer, working now/);

  // Counts, with a word.
  assert.deepEqual(named(nodes, "tab"), ["Tasks", "Review, 4 to look at", "Decisions, 1 to answer", "Done"], "a reminder waiting is one to look at");
  const whose = nodes.filter((n) => n.role === "button" && /^(Mine|Agents|All)\b/.test(n.name)).map((n) => n.name);
  assert.equal(whose.length, 3);
  for (const name of whose) assert.match(name, /^(Mine|Agents|All), \d+ tasks?$/);
  const heading = await nodeFor(page, nodes, `.group[data-group="past_due"] .group-heading`);
  assert.equal(heading?.name, "Past due, 2 tasks");
  assert.match((await nodeFor(page, nodes, `.group[data-group="today"] .group-more`))?.name ?? "", /^\d+ more in Today$/);

  // Review: Looks good, Reopen and Dismiss name their task.
  await page.keyboard.press("Escape");
  await page.click(".tab[data-tab='review']");
  await waitForScreen(page, (s) => s.tab === "review", "Review");
  await page.locator(".row[data-task-id] .row-dismiss").waitFor({ state: "attached" });
  nodes = await axTree(page);
  assert.equal((await nodeFor(page, nodes, `.row[data-task-id="${id.finished}"] .row-looks-good`))?.name, "Looks good, Summarise this week's reading notes");
  assert.equal((await nodeFor(page, nodes, `.row[data-task-id="${id.finished}"] .row-reopen`))?.name, "Reopen, Summarise this week's reading notes");
  const dismiss = await nodeFor(page, nodes, `.row[data-task-id="${id.waiting}"] .row-dismiss`);
  assert.equal(dismiss?.name, "Dismiss, Renew both passports before March");
  assert.notEqual(dismiss?.description, "", "its tooltip says what it does");
  // What the agent said it did is the row's description, read after its name.
  assert.equal((await nodeFor(page, nodes, `.row[data-task-id="${id.finished}"]`))?.description, "Wrote the summary into the weekly update draft.");
  assert.deepEqual(
    nodes.filter((n) => n.role === "heading").map((n) => n.name),
    ["Waiting for your OK, 1 task and 1 reminder", "Finished by agents, 2 tasks"],
  );
  // A waiting reminder (Batch 34): named by its title, where it goes, its list and day; its Dismiss names it.
  const reminderRow = await nodeFor(page, nodes, `.row[data-reminder-id="${reminder}"]`);
  assert.equal(reminderRow?.role, "listitem");
  assert.match(reminderRow?.name ?? "", /^Pool closes early, for reminders, Family, /);
  assert.equal(reminderRow?.props.focusable, true, "it can take the keys");
  assert.equal((await nodeFor(page, nodes, `.row[data-reminder-id="${reminder}"] .row-dismiss`))?.name, "Dismiss, Pool closes early");

  // Decisions (Batch 36): the row named by its question, who asked and why; the group with a word; the answer buttons name their option.
  await page.click(".tab[data-tab='decisions']");
  await waitForScreen(page, (s) => s.tab === "decisions", "Decisions");
  await page.locator(`.row[data-decision-id="${id.decision}"] .row-title`).click();
  await page.locator("#detail-decision .decision-answer").first().waitFor({ state: "visible", timeout: 5_000 });
  nodes = await axTree(page);
  const decisionRow = await nodeFor(page, nodes, `.row[data-decision-id="${id.decision}"]`);
  assert.equal(decisionRow?.role, "listitem");
  assert.match(decisionRow?.name ?? "", /^Buy the second standing desk now\?, asked by your session (just now|\d+ min ago), Spends money$/);
  assert.equal(decisionRow?.props.focusable, true, "it can take the keys");
  assert.equal(await page.locator(".row[aria-current='true']").getAttribute("data-decision-id"), String(id.decision), "the open one is marked");
  assert.equal((await nodeFor(page, nodes, `.group[data-group^="decision:"] .group-heading`))?.name, "Home office, 1 decision");
  assert.deepEqual(
    // The tree's own order isn't the screen's, so by name.
    nodes.filter((n) => n.role === "button" && /^(OK, go with this|Choose this|Send thoughts only)/.test(n.name)).map((n) => n.name).sort(),
    ["Choose this, 2. Wait for January", "OK, go with this, 1. Buy it now", "Send thoughts only"],
  );
  assert.equal((await nodeFor(page, nodes, "#detail-decision .decision-words"))?.name, "Your words");
  assert.equal((await nodeFor(page, nodes, "#detail-decision .open-button"))?.name, "Open example.com");
  await page.keyboard.press("Escape");

  // Done: the dropped task's mark is a button that brings it back, named for its task, its tooltip not read twice.
  await page.click(".tab[data-tab='done']");
  await waitForScreen(page, (s) => s.tab === "done", "Done");
  nodes = await axTree(page);
  const mark = await nodeFor(page, nodes, `.row[data-task-id="${id.dropped}"] .row-done`);
  assert.equal(mark?.role, "button");
  assert.equal(mark?.name, "Bring back, Return the library books");
  assert.equal(mark?.description, "");
  assert.equal(await page.locator(`.row[data-task-id="${id.dropped}"] .row-done`).getAttribute("title"), "Bring back", "the pointer still gets its tooltip");
});

test("the divider says how wide the list is and how wide it can be, and its tooltip names the arrows", async (t) => {
  const { app, page } = await launchApp(t);
  await firstDrawn(page);
  const read = async () => {
    const nodes = await axTree(page);
    const divider = await nodeFor(page, nodes, "#divider");
    const width = await page.evaluate(() => document.getElementById("body")!.clientWidth - 1);
    return { divider: divider!, width };
  };
  let { divider, width } = await read();
  assert.equal(divider.role, "separator");
  assert.equal(divider.props.valuemax, width - MIN_DETAIL, "the widest the list can be beside the pane");
  assert.ok((divider.props.valuemin as number) <= 460 && 460 <= (divider.props.valuemax as number), "its width between the two");
  assert.match(divider.description, /Left/);
  assert.match(divider.description, /Right/);

  // A wider window: the most goes up with it.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1300, 700));
  await eventually(async () => ((await read()).divider.props.valuemax as number) > 900, 5_000, "the most to follow the window");
  ({ divider, width } = await read());
  assert.equal(divider.props.valuemax, width - MIN_DETAIL);
});

test("the notes, read with their links, are a group named for what Return does, and the link inside keeps its name", async (t) => {
  let id = 0;
  const { page } = await launchApp(t, {
    prepare: (store) => void (id = store.addTask(YOU, { title: "Comment on the spec", due: TODAY, notes: "See https://example.com/spec today." }).id),
  });
  await firstDrawn(page);
  await openRow(page, id);
  await page.locator("#detail-fields .edit-notes-read").waitFor({ state: "attached", timeout: 5_000 });
  const nodes = await axTree(page);
  const notes = await nodeFor(page, nodes, "#detail-fields .edit-notes-read");
  assert.equal(notes?.role, "group");
  assert.match(notes!.name, /^Notes\b/);
  assert.match(notes!.name, /Return/);
  const link = await nodeFor(page, nodes, "#detail-fields .note-link");
  assert.equal(link?.role, "link");
  assert.equal(link?.name, "https://example.com/spec");
});

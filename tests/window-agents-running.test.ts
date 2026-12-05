// The Agents side of the switch on Tasks (spec, "Tasks"): who has each task,
// and which an agent's session is working on now, with "Show in Rex" when
// the session has a pane to go to. When the session ends, the row says so
// within a couple of seconds. No real agent: the sessions are the store's
// records, made in the test's own store.
import test from "node:test";
import assert from "node:assert/strict";
import { addDays, databaseFile, openStore, today as todayOf } from "../src/store/index.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { APP, CLI, inSession, OWN, readAgentRow, YOU } from "./window-agents-helpers.ts";
import { firstDrawn, titlesOnScreen, waitForScreen } from "./window-lists-screen.ts";

test("the Agents side shows who has each task and which are being worked on now", async (t) => {
  const today = todayOf(new Date());
  const ids: Record<string, number> = {};
  const sessions: Record<string, number> = {};
  const { page, folder } = await launchApp(t, {
    prepare: (store) => {
      ids.mine = store.addTask(YOU, { title: "Call the plumber", due: today }).id;
      // Handed to an agent for tomorrow morning: nothing running yet.
      ids.handed = store.addTask(YOU, { title: "Plan the block", due: today }).id;
      const nine = new Date();
      nine.setDate(nine.getDate() + 1);
      nine.setHours(9, 0, 0, 0);
      store.handOff(YOU, ids.handed, "trainer", nine);
      // Started from the window, in a pane in Rex.
      ids.watched = store.addTask(YOU, { title: "Draft the post", due: today }).id;
      const watched = store.startSession(YOU, ids.watched, "writer").session;
      store.setSessionPlace(YOU, watched.id, "pane-7");
      sessions.watched = watched.id;
      // Started with nobody watching, with no pane noted yet.
      ids.unwatched = store.addTask(YOU, { title: "Sort the inbox", due: today }).id;
      sessions.unwatched = store.startSession(CLI, ids.unwatched, "claude").session.id;
      // In progress in a session you opened yourself: the app has no record of it.
      ids.own = store.addTask(YOU, { title: "Book the flights", due: today, who: "claude" }).id;
      store.startWork(OWN, ids.own);
    },
  });
  await firstDrawn(page);
  let screen = await waitForScreen(page, (s) => s.whose === "mine", "Mine");
  assert.deepEqual(titlesOnScreen(screen).today, ["Call the plumber"], "your side has only yours");

  await page.click(".whose-option[data-whose='agents']");
  screen = await waitForScreen(page, (s) => s.whose === "agents", "Agents");
  assert.deepEqual(titlesOnScreen(screen).today?.sort(), ["Book the flights", "Draft the post", "Plan the block", "Sort the inbox"]);

  const handed = await readAgentRow(page, ids.handed!);
  assert.deepEqual(handed, { who: "Trainer", tag: null, running: false, about: null, rex: null }, "handed off, not started");

  const watched = (await readAgentRow(page, ids.watched!))!;
  assert.deepEqual([watched.who, watched.tag, watched.running, watched.rex], ["Writer", "Working now", true, "Show in Rex"]);
  assert.match(watched.about!, /^Writer is working on it now, since today, .+\.$/);

  const unwatched = (await readAgentRow(page, ids.unwatched!))!;
  assert.deepEqual([unwatched.who, unwatched.tag, unwatched.running, unwatched.rex], ["Claude", "Working now", true, null]);
  assert.match(unwatched.about!, /^Claude is working on it now, with nobody watching, since today, .+\.$/);

  const own = await readAgentRow(page, ids.own!);
  assert.deepEqual([own?.who, own?.tag, own?.running], ["Claude", "In progress", false], "in progress, but no session the app knows of");

  // "Show in Rex" is its own button: it doesn't open the task.
  const rexOnRow = await page.evaluate((id) => {
    const button = document.querySelector<HTMLElement>(`.row[data-task-id='${id}'] .row-rex`)!;
    return { tag: button.tagName, inRow: button.closest(".row") !== null };
  }, ids.watched!);
  assert.deepEqual(rexOnRow, { tag: "BUTTON", inRow: true });

  // The sessions end: one finished its task, the other stopped before it was done.
  const agent = openStore(databaseFile(folder));
  t.after(() => agent.close());
  const writer = agent.sessions(YOU, { taskId: ids.watched! })[0]!;
  agent.finishTask(inSession(writer), ids.watched!, "Drafted it.");
  agent.endSession(APP, sessions.watched!);
  agent.endSession(APP, sessions.unwatched!);
  screen = await waitForScreen(
    page,
    (s) => !(titlesOnScreen(s).today ?? []).includes("Draft the post") && !(titlesOnScreen(s).today ?? []).includes("Sort the inbox"),
    "the finished task to leave, and the stopped one to go back to you",
    2_000,
  );
  assert.deepEqual(titlesOnScreen(screen).today?.sort(), ["Book the flights", "Plan the block"]);
  await page.click(".whose-option[data-whose='mine']");
  await waitForScreen(page, (s) => s.whose === "mine" && (titlesOnScreen(s).today ?? []).includes("Sort the inbox"), "the stopped task on Mine");
  const back = await readAgentRow(page, ids.unwatched!);
  assert.deepEqual([back?.who, back?.tag, back?.running], [null, null, false], "yours again, with nothing running");
});

test("a task with an agent working on it shows so on every side it is on, and on tasks due later too", async (t) => {
  const later = addDays(todayOf(new Date()), 5);
  let id = 0;
  const { page } = await launchApp(t, {
    prepare: (store) => {
      id = store.addTask(YOU, { title: "Draft the post", due: later }).id;
      store.startSession(YOU, id, "writer");
    },
  });
  await firstDrawn(page);
  await page.click(".whose-option[data-whose='all']");
  await waitForScreen(page, (s) => s.whose === "all", "All");
  await page.click(".group[data-group='upcoming'] .group-heading");
  const row = (await eventually(() => readAgentRow(page, id), 5_000, "the row"))!;
  assert.deepEqual([row.who, row.tag, row.running], ["Writer", "Working now", true]);
});

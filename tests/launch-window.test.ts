// Start with agent in the window (spec, "One click"), in the real app with
// its window hidden, pointed at the stand-ins for rex, claude and open
// (helpers/launch-standins.ts) and a throwaway folder of agent files: the
// button that names the agent, the list to pick another, "In progress with"
// and "Show in Rex" while it runs, the plain line when it stopped before it
// was done, and why a task has no Start.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { today as todayOf, type TaskId } from "../src/store/index.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { CLI, inSession, noticeSays, openTask, YOU } from "./window-agents-helpers.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";

/** What #detail-start shows. */
function readStart(page: Page) {
  return page.evaluate(() => {
    const box = document.getElementById("detail-start")!;
    const text = (selector: string) => box.querySelector(selector)?.textContent ?? null;
    const list = box.querySelector<HTMLSelectElement>(".start-pick-list");
    return {
      button: text(".start-button"),
      options: list ? [...list.options].map((o) => [o.value, o.textContent]) : null,
      picked: list?.value ?? null,
      status: text(".start-status"),
      why: text(".start-why"),
      show: text(".start-show"),
      stopped: [...box.querySelectorAll(".start-stopped p")].map((p) => p.textContent),
      quoted: [...box.querySelectorAll(".start-stopped blockquote")].map((q) => q.textContent),
      note: text(".start-note"),
      said: text(".start-said"),
      off: text(".start-off"),
      greyed: box.querySelector<HTMLButtonElement>(".start-button")?.disabled ?? null,
    };
  });
}

type StartShown = Awaited<ReturnType<typeof readStart>>;

/** Wait until #detail-start shows what `check` looks for, and give what it shows. */
const waitForStart = (page: Page, check: (s: StartShown) => boolean, what: string): Promise<StartShown> =>
  eventually(async () => {
    const s = await readStart(page);
    return check(s) ? s : null;
  }, 10_000, what) as Promise<StartShown>;

test("Start names the agent, a pick from the list is kept, and the session shows while it runs and after it stops", async (t) => {
  const stand = standIns(t);
  stand.claudeMode("wait");
  let id = 0 as TaskId;
  const { page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (store) => {
      id = store.addTask(YOU, { title: "Draft the blog intro", due: todayOf(new Date()) }).id;
    },
  });
  await firstDrawn(page);
  await openTask(page, id);

  // A task you typed: the agent its words match, and the list of the others.
  let start = await waitForStart(page, (s) => s.options !== null && s.options.length > 1, "the agents");
  assert.equal(start.button, "Start with Writer");
  assert.deepEqual(start.options, [
    ["claude", "Claude"],
    ["money-helper", "Money helper"],
    ["trainer", "Trainer"],
    ["writer", "Writer"],
  ]);
  assert.equal(start.picked, "writer");

  // Pick another: the button names it at once, and it is kept as the task's suggested agent.
  await page.selectOption("#detail-start .start-pick-list", "trainer");
  start = await waitForStart(page, (s) => s.button === "Start with Trainer", "the button to name the pick");
  await eventually(() => store.getTask(YOU, id).suggestedAgent === "trainer", 5_000, "the pick kept");

  // Start: a tab in Rex, and the detail says who works on it, with a way to it.
  await page.click("#detail-start .start-button");
  start = await waitForStart(page, (s) => s.status === "In progress with Trainer" && s.show === "Show in Rex", "in progress");
  assert.equal(start.button, null, "no second Start while it runs");
  const [session] = store.sessions(YOU, { taskId: id });
  assert.deepEqual([session!.agent, session!.attended, session!.startedBy], ["trainer", true, "window"]);
  assert.deepEqual(stand.rexState().panes.map((p) => p.label), ["Draft the blog intro"]);
  assert.ok(stand.rexCalls().every((c) => c.args.includes("--autostart=false")));

  // Show in Rex: its tab, then Rex itself (the stand-in for open, here).
  await page.click("#detail-start .start-show");
  await eventually(() => stand.openCalls().length === 1, 5_000, "Rex to be brought forward");
  assert.deepEqual(stand.openCalls()[0]!.args, ["-b", "com.superlogical.rex"]);
  assert.ok(stand.rexCalls().some((c) => c.args[0] === "focus" && c.args.includes(session!.place!)));

  // The agent writes a note and stops before it's done: the detail says so, with that note, and Start is back.
  store.addTrailLine(inSession(session!), id, "Outlined three openings; the tone is your call.");
  stand.release();
  start = await waitForStart(page, (s) => s.stopped.length > 0 && s.button !== null, "the stopped line");
  // The app's words and the agent's are never one sentence: its note is set apart as a quote (Batch 6).
  assert.deepEqual(start.stopped, ["Trainer stopped before it was done.", "Its last note:"]);
  assert.deepEqual(start.quoted, ["Outlined three openings; the tone is your call."]);
  assert.equal(start.button, "Start with Trainer", "its suggested agent, kept");
  assert.equal(start.status, null);
});

test("when Rex can't open the tab, the window says why and the task is still yours", async (t) => {
  const stand = standIns(t);
  stand.rexMode({ fail: ["new", "window new"] });
  let id = 0 as TaskId;
  const { page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (store) => {
      id = store.addTask(YOU, { title: "Call the plumber", due: todayOf(new Date()) }).id;
    },
  });
  await firstDrawn(page);
  await openTask(page, id);
  let start = await waitForStart(page, (s) => s.options !== null && s.options.length > 1, "the agents");
  assert.equal(start.button, "Start with Claude", "no agent's words match: plain Claude");
  await page.click("#detail-start .start-button");
  start = await waitForStart(page, (s) => s.said !== null, "why it wasn't started");
  assert.equal(start.said, "Claude didn't start: Rex couldn't open a tab for it. Try again.");
  assert.equal(start.button, "Start with Claude");
  // It never got going: one line says so, not two (Batch 10, F-16), and after a restart the window says it didn't start, not that it stopped.
  assert.deepEqual(start.stopped, []);
  await page.reload();
  await firstDrawn(page);
  await openTask(page, id);
  start = await waitForStart(page, (s) => s.button !== null && s.stopped.length > 0, "the line after a restart");
  assert.deepEqual([start.stopped, start.said], [["Claude didn't start. The trail says why."], null]);
  const task = store.getTask(YOU, id);
  assert.deepEqual([task.status, task.who], ["open", null]);
  assert.equal(stand.claudeCalls().length, 0);
});

test("a Start that can't run on a task handed to an agent changes nothing: the hand-off stays, and the window says why", async (t) => {
  const stand = standIns(t);
  let id = 0 as TaskId;
  const { page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (store) => {
      id = store.addTask(YOU, { title: "Look into standing desks", due: todayOf(new Date()) }).id;
      // Handed, for tomorrow, to an agent whose file is gone from this Mac.
      store.handOff(YOU, id, "researcher", new Date(Date.now() + 86_400_000));
    },
  });
  await firstDrawn(page);
  await page.click(".whose-option[data-whose='agents']");
  await waitForScreen(page, (s) => s.whose === "agents", "Agents");
  await openTask(page, id);
  // Since Batch 13 (L-4) Start is greyed before it is pressed, and says why
  // where a failed Start's line shows. The launcher still refuses such a
  // start in its own words (launch-start.test.ts).
  const start = await waitForStart(page, (s) => s.button === "Start with Researcher" && s.off !== null, "the button naming the agent it is handed to, greyed");
  const before = store.getTask(YOU, id);
  assert.equal(start.off, "Researcher isn't an agent on this Mac. Pick another beside Start.");
  assert.equal(start.greyed, true);
  await page.locator("#detail-start .task-actions").focus();
  await page.keyboard.press("Meta+r");
  await noticeSays(page, /Researcher isn't an agent on this Mac\. Pick another beside Start\./);
  // Start read again after Command-R (review of Batch 13, R-6): it left no failure line, and stays greyed with its reason.
  const after = await readStart(page);
  assert.deepEqual([after.stopped, after.said], [[], null], "nothing stopped: nothing started");
  assert.deepEqual([after.off, after.greyed], [start.off, true], "still greyed, with the same reason");
  assert.deepEqual(store.getTask(YOU, id), before, "still handed to the researcher for tomorrow, with no try used");
  assert.deepEqual(store.sessions(YOU, { taskId: id }), []);
  assert.equal(stand.rexCalls().filter((c) => c.args[0] === "new" || c.args[1] === "new").length, 0, "no tab was opened");
});

test("a pick on a task handed to an agent hands it to your pick, so the button names it after a restart too", async (t) => {
  const stand = standIns(t);
  const ids: Record<string, TaskId> = {};
  const { page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (store) => {
      ids.handed = store.addTask(YOU, { title: "Draft the newsletter", due: todayOf(new Date()) }).id;
      store.handOff(YOU, ids.handed, "writer", new Date(Date.now() + 86_400_000));
      ids.yours = store.addTask(YOU, { title: "Call the plumber", due: todayOf(new Date()) }).id;
    },
  });
  await firstDrawn(page);
  await page.click(".whose-option[data-whose='all']");
  await waitForScreen(page, (s) => s.whose === "all", "All");

  // Handed to the writer for tomorrow: picking the trainer hands it to the trainer, and the writer's hand-off is called off.
  await openTask(page, ids.handed!);
  await waitForStart(page, (s) => s.button === "Start with Writer", "the agent it is handed to");
  await page.selectOption("#detail-start .start-pick-list", "trainer");
  await waitForStart(page, (s) => s.button === "Start with Trainer", "the button to name the pick");
  await eventually(() => store.getTask(YOU, ids.handed!).who === "trainer", 5_000, "the pick to be who it is handed to");
  const handed = store.getTask(YOU, ids.handed!);
  assert.deepEqual([handed.handoffAt, handed.suggestedAgent, handed.status], [null, null, "open"]);
  assert.match(store.trail(YOU, ids.handed!).at(-1)!.text, /Called off the hand-off to Writer\./);

  // Not handed to anyone: the pick is its suggested agent, and who stays you.
  await openTask(page, ids.yours!);
  await waitForStart(page, (s) => s.options !== null && s.options.length > 1, "the agents");
  await page.selectOption("#detail-start .start-pick-list", "money-helper");
  await eventually(() => store.getTask(YOU, ids.yours!).suggestedAgent === "money-helper", 5_000, "the pick kept as its suggestion");
  assert.equal(store.getTask(YOU, ids.yours!).who, null);

  // After a restart of the window, each button names the pick.
  await page.reload();
  await firstDrawn(page);
  await page.click(".whose-option[data-whose='all']");
  await waitForScreen(page, (s) => s.whose === "all", "All");
  for (const [id, label] of [[ids.handed!, "Start with Trainer"], [ids.yours!, "Start with Money helper"]] as const) {
    await openTask(page, id);
    await waitForStart(page, (s) => s.button === label, label);
  }
});

test("a done, dropped or waiting task has no Start, and says why", async (t) => {
  const stand = standIns(t);
  const ids: Record<string, TaskId> = {};
  const { page } = await launchApp(t, {
    env: stand.env(),
    prepare: (store) => {
      ids.done = store.addTask(YOU, { title: "Send the invoice" }).id;
      store.finishTask(YOU, ids.done);
      ids.dropped = store.addTask(YOU, { title: "Old idea" }).id;
      store.dropTask(YOU, ids.dropped);
      // Made by a session nobody watched: it waits for your OK.
      const host = store.addTask(YOU, { title: "Sort the inbox" }).id;
      const session = store.startSession(CLI, host, "claude").session;
      ids.waiting = store.addTask(inSession(session), { title: "Reply to the landlord" }).id;
    },
  });
  await firstDrawn(page);
  // Each from the tab it is on: waiting in Review, done and dropped in Done.
  for (const [which, tab, words] of [
    ["waiting", "review", "Waiting for your OK No agent can start on it until you approve it below."],
    ["done", "done", "Done today"],
    ["dropped", "done", "Dropped today"],
  ] as const) {
    await page.click(`.tab[data-tab='${tab}']`);
    await waitForScreen(page, (s) => s.tab === tab, tab);
    await openTask(page, ids[which]!);
    // Where it stands, the day for done or dropped (Batch 10, F-24).
    const start = await waitForStart(page, (s) => (s.note ?? `${s.status} ${s.why}`) === words, `${which}: ${words}`);
    assert.equal(start.button, null);
  }
  assert.equal(stand.rexCalls().length, 0, "Rex wasn't asked anything");
});

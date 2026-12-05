// Batch 15, item 1: after an agent's session stops before its task is done,
// Who is back to you and the line above Start says "Trainer stopped before
// it was done". Start then offers that agent again: after a suggested agent,
// before the guess from the task's words, and only if this Mac has it, so
// Batch 13's greyed Start (an agent this Mac lacks) never comes from it. A
// rule in the window only (src/launch/agents.ts, startWith, as the window's
// main process asks it). Throwaway data folder, the test agents, stand-ins
// for rex and claude, a hidden window. Nothing is started.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import type { Actor, Store } from "../src/store/index.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { CLI, openTask, storeHas, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";

/** A session of `agent` on the task that ended with the task still in progress: it goes back to you. */
function stoppedBy(store: Store, id: number, agent: string): void {
  const { session } = store.startSession(CLI, id, agent);
  store.setSessionPlace(CLI, session.id, "pane-1");
  const own: Actor = { kind: "started session", via: "connector", session };
  store.addTrailLine(own, id, "Got part of the way.");
  store.endSession(CLI, session.id);
}

/** What the top of the open task shows, and Suggested agent's box. */
function readStart(page: Page) {
  return page.evaluate(() => {
    const box = document.getElementById("detail-start")!;
    const main = box.querySelector<HTMLButtonElement>(".start-button");
    const list = box.querySelector<HTMLSelectElement>(".start-pick-list");
    const suggested = document.querySelector<HTMLSelectElement>("#detail-fields select[aria-label='Suggested agent']");
    return {
      button: main?.textContent ?? null,
      greyed: main?.disabled ?? null,
      picked: list?.value ?? null,
      line: box.querySelector(".start-stopped-line")?.textContent ?? null,
      off: box.querySelector(".start-off")?.textContent ?? null,
      suggested: suggested?.selectedOptions[0]?.textContent ?? null,
    };
  });
}

type Shown = Awaited<ReturnType<typeof readStart>>;

const waitForStart = (page: Page, check: (s: Shown) => boolean, what: string): Promise<Shown> =>
  eventually(async () => {
    const s = await readStart(page);
    return check(s) ? s : null;
  }, 10_000, what) as Promise<Shown>;

test("after an agent stopped before a task was done, Start offers that agent again, unless a suggested agent or a missing agent says otherwise", async (t) => {
  const stand = standIns(t);
  const ids = { plain: 0, guessed: 0, suggested: 0, missing: 0 };
  const { page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (st) => {
      // Words that match no agent: Start named plain Claude after Trainer stopped.
      ids.plain = st.addTask(CLI, { title: "Pick a new pair of running shoes", due: TODAY }).id;
      stoppedBy(st, ids.plain, "trainer");
      // Words that match Writer: Start named the guess after Trainer stopped.
      ids.guessed = st.addTask(CLI, { title: "Draft the blog intro", due: TODAY }).id;
      stoppedBy(st, ids.guessed, "trainer");
      // A suggested agent still comes first.
      ids.suggested = st.addTask(CLI, { title: "Sort the receipts", due: TODAY, suggestedAgent: "money-helper" }).id;
      stoppedBy(st, ids.suggested, "trainer");
      // An agent this Mac doesn't have: not offered, so Start isn't greyed for it.
      ids.missing = st.addTask(CLI, { title: "Call the plumber", due: TODAY }).id;
      stoppedBy(st, ids.missing, "ghostwriter");
    },
  });
  await firstDrawn(page);
  await waitForScreen(page, (s) => s.whose === "mine", "Mine");

  await openTask(page, ids.plain);
  let start = await waitForStart(page, (s) => s.line !== null && s.button !== null, "the stopped task");
  assert.deepEqual(
    { button: start.button, greyed: start.greyed, picked: start.picked, line: start.line, suggested: start.suggested },
    { button: "Start with Trainer", greyed: false, picked: "trainer", line: "Trainer stopped before it was done.", suggested: "None" },
    "the agent that stopped, named on Start and chosen in its list; nothing kept on the task",
  );
  assert.deepEqual([store.getTask(CLI, ids.plain).who, store.getTask(CLI, ids.plain).suggestedAgent], [null, null], "nothing in the store changed");

  await openTask(page, ids.guessed);
  start = await waitForStart(page, (s) => s.line !== null && s.button !== null && s.picked === "trainer", "the guessed task");
  assert.equal(start.button, "Start with Trainer", "before the guess");
  assert.equal(start.suggested, "None", "Suggested agent shows no guess Start doesn't offer");
  // Pick another: kept as its suggested agent, which wins from then on.
  await page.selectOption("#detail-start .start-pick-list", "writer");
  await storeHas(store, ids.guessed, (task) => task.suggestedAgent === "writer", "the pick kept");
  start = await waitForStart(page, (s) => s.button === "Start with Writer" && s.suggested === "Writer", "the pick to stay");

  await openTask(page, ids.suggested);
  start = await waitForStart(page, (s) => s.line !== null && s.button !== null, "the suggested task");
  assert.deepEqual([start.button, start.picked], ["Start with Money helper", "money-helper"], "a suggested agent still wins");

  await openTask(page, ids.missing);
  start = await waitForStart(page, (s) => s.line !== null && s.button !== null, "the missing agent's task");
  assert.deepEqual(
    { button: start.button, greyed: start.greyed, off: start.off, line: start.line },
    { button: "Start with Claude", greyed: false, off: null, line: "Ghostwriter stopped before it was done." },
    "an agent this Mac lacks isn't offered, and Start isn't greyed for it",
  );
  assert.equal(stand.claudeCalls().length, 0, "nothing was started");
});

// Batch 10's review, when another program holds the tasks file:
// - R-2: the wait runs out, and what the person typed stays in its box; leaving the
//   box again saves it.
// - R-3: quitting while a write of the window's waits for the file: the app
//   quits once it is made.
// - R-4: Command-Z while a change is on its way takes back that change, not
//   an older one; Start waits for the edits sent before it.
// - R-6: "Waiting for your tasks file" stays until the answer takes its
//   place, in a look of its own.
// - R-7: a later change that works clears a failure still showing.
// The file is held the way the tests of F-37 hold it: a second connection
// with BEGIN IMMEDIATE. The real app, hidden, on a throwaway folder, with
// stand-ins for rex and claude; a shorter wait for the file where the test
// waits for it to run out (TEST_ONLY.giveUpMs, read only under the test runner).
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { windowTurns } from "../src/main/turn.ts";
import { TEST_ONLY } from "../src/test-settings.ts";
import { openStore } from "../src/store/index.ts";
import { FILE_STAYED_BUSY, WAITING_FOR_FILE } from "../src/window/words.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu, CLI, notice, noticeSays, openTask, storeHas, taskIn, TODAY } from "./window-edit-helpers.ts";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Hold the tasks file as another program writing to it would. */
function holdFile(t: { after: (fn: () => void) => void }, file: string): { release(): void } {
  const busy = new DatabaseSync(file);
  t.after(() => busy.isOpen && busy.close());
  busy.exec("BEGIN IMMEDIATE");
  return {
    release() {
      if (busy.isOpen && busy.isTransaction) busy.exec("ROLLBACK");
    },
  };
}

/** How the notice looks: how it went, its dot's fill and edge, and whether it can be closed. */
const noticeLook = (page: Page) =>
  page.evaluate(() => {
    const el = document.getElementById("notice")!;
    const dot = el.querySelector(".notice-dot");
    const accent = (() => {
      const span = document.createElement("span");
      span.style.color = getComputedStyle(document.documentElement).getPropertyValue("--accent");
      document.body.append(span);
      const colour = getComputedStyle(span).color;
      span.remove();
      return colour;
    })();
    return {
      how: el.dataset.how ?? null,
      accentDot: dot ? getComputedStyle(dot).backgroundColor === accent : false,
      ringed: dot ? getComputedStyle(dot).borderTopWidth !== "0px" : false,
      close: el.querySelector(".notice-close") !== null,
    };
  });

test("R-4: Start waits for the window's writes sent before it, without a place in the line", async (t) => {
  const folder = scratchFolder(t);
  const file = join(folder, "tasks.db");
  openStore(file).close();
  const turns = windowTurns(file, { giveUpMs: 3_000, stepMs: 200 });
  t.after(() => turns.close());
  const other = new DatabaseSync(file);
  t.after(() => other.isOpen && other.close());
  other.exec("BEGIN IMMEDIATE");
  const order: string[] = [];
  // The edit looks at the file every 200 ms from 0; Start, sent 100 ms later, from 100. The file is let go at 250,
  // so Start's look at 300 comes before the edit's at 400: before, Start went first.
  const edit = turns.inTurn(() => order.push("edit"), () => order.push("edit gave up"));
  await pause(100);
  const start = turns.free().then((free) => order.push(free ? "start" : "start gave up"));
  await pause(150);
  other.exec("ROLLBACK");
  await Promise.all([edit, start]);
  assert.deepEqual(order, ["edit", "start"]);
});

test("R-3: the line says whether a write waits in it, and when it is empty", async (t) => {
  const folder = scratchFolder(t);
  const file = join(folder, "tasks.db");
  openStore(file).close();
  const turns = windowTurns(file, { giveUpMs: 3_000, stepMs: 20 });
  t.after(() => turns.close());
  const other = new DatabaseSync(file);
  t.after(() => other.isOpen && other.close());
  assert.equal(turns.writing(), false);
  other.exec("BEGIN IMMEDIATE");
  let made = false;
  void turns.inTurn(() => (made = true), () => undefined);
  assert.equal(turns.writing(), true, "a write waits in the line");
  setTimeout(() => other.exec("ROLLBACK"), 100);
  await turns.settled();
  assert.deepEqual([made, turns.writing()], [true, false], "settled once it is made");
});

test("R-4 and R-3: Command-Z while an edit waits for the file takes back that edit; Start gives the agent the edit; quitting waits for the notes typed", async (t) => {
  const stand = standIns(t);
  stand.claudeMode("wait");
  const { app, page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (s) => void s.addTask(CLI, { title: "Plan the trip", due: TODAY, notes: "before" }),
  });
  await openTask(page, 1);
  const title = page.locator("#detail-fields .edit-title");
  const notes = page.locator("#detail-fields .edit-notes");

  // An older change, made at once.
  await title.fill("Plan the Lisbon trip");
  await title.press("Enter");
  await storeHas(store, 1, (x) => x.title === "Plan the Lisbon trip", "the rename");
  await title.blur();

  // The file is busy: the notes wait, and Command-Z is pressed meanwhile.
  let held = holdFile(t, store.file);
  await notes.fill("after");
  await notes.blur();
  await chooseMenu(app, "undo");
  await pause(300);
  assert.equal(taskIn(store, 1).title, "Plan the Lisbon trip", "nothing taken back while the edit waits");
  held.release();
  await noticeSays(page, 'Undid the change to "Plan the Lisbon trip".');
  await storeHas(store, 1, (x) => x.notes === "before", "the notes edit taken back");
  assert.equal(taskIn(store, 1).title, "Plan the Lisbon trip", "the older change stays");

  // An edit waits for the file, then Start: the agent gets the task with the edit.
  held = holdFile(t, store.file);
  await notes.fill("Book the ferry first.");
  await notes.blur();
  await page.click("#detail-start .start-button");
  await pause(300);
  held.release();
  await eventually(() => stand.claudeCalls().length === 1, 10_000, "the agent to start");
  assert.ok(JSON.stringify(stand.claudeCalls()[0]!.args).includes("Book the ferry first."), "the agent was given the notes as edited");

  // Notes typed and not left, the file busy as the app quits: kept once the file is free.
  await notes.click();
  await notes.press("End");
  await notes.pressSequentially(" Then the hotel.");
  held = holdFile(t, store.file);
  await app.evaluate(({ app }) => app.quit()).catch(() => undefined);
  await pause(300);
  held.release();
  await storeHas(store, 1, (x) => x.notes === "Book the ferry first. Then the hotel.", "the notes typed, kept as the app quits");
});

test("R-2, R-6 and R-7: the window says it waits until the answer, in its own look; when the wait runs out the notes stay in their box, and leaving it again saves them and clears the failure", async (t) => {
  const { page, store } = await launchApp(t, {
    env: { [TEST_ONLY.giveUpMs]: "3000" },
    prepare: (s) => void s.addTask(CLI, { title: "Plan the trip", due: TODAY, notes: "old notes" }),
  });
  await openTask(page, 1);
  // From here the page's clock is moved on, not waited for; the main process's wait for the file runs in real time.
  await page.clock.install();
  const held = holdFile(t, store.file);
  const notes = page.locator("#detail-fields .edit-notes");
  await notes.fill("new notes");
  await notes.blur();

  await page.clock.fastForward(1_100);
  await noticeSays(page, WAITING_FOR_FILE);
  const waiting = await noticeLook(page);
  assert.deepEqual(waiting, { how: "waiting", accentDot: false, ringed: true, close: false }, "its own look, not the dot of a change that worked");
  // Past the 6 seconds a notice that worked stays: still waiting.
  await page.clock.fastForward(7_000);
  assert.equal(await notice(page), WAITING_FOR_FILE, "it stays until the answer");

  // The wait runs out: the failure takes its place, and what the person typed stays in the box.
  await noticeSays(page, FILE_STAYED_BUSY);
  assert.deepEqual(await noticeLook(page), { how: "failed", accentDot: false, ringed: false, close: true });
  assert.equal(await notes.inputValue(), "new notes", "the notes the person typed are still in their box");
  assert.equal(taskIn(store, 1).notes, "old notes", "nothing was changed");

  // The file is free: leaving the box again saves them, and the failure goes.
  held.release();
  await notes.focus();
  await notes.blur();
  await storeHas(store, 1, (x) => x.notes === "new notes", "the notes saved on leaving the box again");
  await eventually(async () => !(await notice(page)).includes(FILE_STAYED_BUSY), 5_000, "the failure to go");
});

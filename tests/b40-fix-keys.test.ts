// Batch 40 review, the keys' half-second pause after a row leaves Review
// (src/renderer/keys/land.ts). Once a press takes a row out of Review, the
// keys land on what took its place and Return and Space do nothing there for
// a moment, so a quick second press acts on nothing:
// - B40R-1: the pause holds when the list is drawn again inside it (the
//   window's own watch redraws every row after a change).
// - B40R-3: a second Return held down inside the pause doesn't act once the
//   pause ends.
// - B40R-4: switching to Review with Command-2 gets no pause.
// - B40R-5: closing an opened reminder with Escape, or a tab's key, gets no
//   pause; only Approve and Dismiss do.
// - B40R-9: a Space whose key up never came (the window lost focus) doesn't
//   swallow the next Space.
//
// The real window, hidden, on a throwaway data folder, with the stand-ins for
// Rex, Claude Code and Reminders: it never takes the Mac's focus.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { HANDOFF_STARTER } from "../src/launch/handoffs.ts";
import { addDays, today, type Actor } from "../src/store/index.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";
import { launchWithReminders, unwatchedRunOn, waitingReminder } from "./helpers/waiting-reminders.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { firstDrawn } from "./window-lists-screen.ts";

const TOMORROW = addDays(today(new Date()), 1);

/** The window drawn again at once, as the watch does after any change to the file. */
const redraw = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send("tasks:changed");
  });

/** What has the keys, in a few words. */
const keysOn = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return el === null || el === document.body ? "nothing" : `${el.tagName.toLowerCase()} ${el.dataset.focusKey ?? el.className}`;
  });

/** Review with three finished tasks, the keys on the first one's Looks good, past a new button's own pause. */
async function onLooksGood(t: test.TestContext) {
  const ids = { first: 0, second: 0, third: 0 };
  const running = await launchApp(t, {
    prepare: (s) => {
      for (const [key, title] of [["third", "Book the dentist"], ["second", "File the receipts"], ["first", "Summarise the reading notes"]] as const) {
        ids[key] = s.addTask(OWN, { title }).id;
        s.finishTask(OWN, ids[key], "Did it.");
      }
    },
  });
  const { page } = running;
  await firstDrawn(page);
  await page.click("#tabs [data-tab='review']");
  const looksGood = page.locator(`.row[data-task-id='${ids.first}'] .row-looks-good`);
  await looksGood.waitFor({ state: "attached" });
  await looksGood.focus();
  await page.waitForTimeout(700);
  return { ...running, ids };
}

test("B40R-1: a redraw inside the pause after Looks good on a row keeps it: a second Space reopens nothing", async (t) => {
  const { app, page, store, ids } = await onLooksGood(t);
  await page.keyboard.press(" ");
  await page.waitForFunction((id) => (document.activeElement as HTMLElement | null)?.dataset.taskId === String(id), ids.second);
  const landed = Date.now();
  await page.evaluate(() => ((window as unknown as { landedOn: Element | null }).landedOn = document.activeElement));
  await redraw(app);
  // The rows drawn again: the keys are on the new row for the same task.
  await page.waitForFunction(
    (id) => {
      const el = document.activeElement as HTMLElement | null;
      return el !== (window as unknown as { landedOn: Element | null }).landedOn && el?.dataset.taskId === String(id);
    },
    ids.second,
    { timeout: 2_000 },
  );
  await page.keyboard.press(" ");
  const pressed = Date.now() - landed;
  await page.waitForTimeout(800);
  assert.ok(pressed < 450, `the second Space came inside the pause (${pressed} ms after the landing)`);
  assert.deepEqual(
    [store.getTask(YOU, ids.first).status, store.getTask(YOU, ids.second).status],
    ["done", "done"],
    "after the redraw, the second Space still did nothing to the next finished task",
  );
});

test("B40R-3: a second Return held down on Approve starts no agent when the pause ends", async (t) => {
  const stand = standIns(t);
  stand.claudeMode("wait");
  let id = 0;
  const { page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (s) => {
      const inbox = s.addTask(YOU, { title: "Sort the inbox" });
      s.handOff(YOU, inbox.id, "claude");
      const { session } = s.startSession(HANDOFF_STARTER, inbox.id, "claude", { handoff: true });
      const run: Actor = { kind: "started session", via: "connector", session };
      id = s.addTask(run, { title: "Renew both passports before March" }).id;
      s.endSession(YOU, session.id);
    },
  });
  await firstDrawn(page);
  await page.click("#tabs [data-tab='review']");
  await page.locator(`.row[data-task-id='${id}']`).waitFor({ state: "attached" });
  await page.click(`.row[data-task-id='${id}'] .row-title`);
  const approve = page.locator("#detail button", { hasText: "Approve" }).first();
  await approve.waitFor({ state: "visible" });
  await approve.focus();
  await page.waitForTimeout(900);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(120);
  // Held down: the first call presses it, each later one is a repeat, past the pause's end.
  const held = Date.now();
  await page.keyboard.down("Enter");
  while (Date.now() - held < 1_000) {
    await page.waitForTimeout(40);
    await page.keyboard.down("Enter");
  }
  await page.keyboard.up("Enter");
  await eventually(() => store.getTask(YOU, id).waitingForOk === false, 5_000, "the first Return approves it");
  await page.waitForTimeout(1_000);
  assert.deepEqual(
    [store.getTask(YOU, id).status, store.sessions(YOU, { taskId: id }).length, stand.rexCalls().length],
    ["open", 0, 0],
    `after a held second Return, the task is approved, still open, and no agent was started (the keys are on ${await keysOn(page)})`,
  );
});

test("B40R-4: Command-2 from a row in Tasks, then Return at once, opens the Review row the keys landed on", async (t) => {
  const { page } = await launchApp(t, {
    prepare: (s) => {
      const day = today(new Date());
      s.addTask(YOU, { title: "Call the bank", due: day });
      s.addTask(YOU, { title: "Write the update", due: day });
      const done = s.addTask(OWN, { title: "Summarise the reading notes" }).id;
      s.finishTask(OWN, done, "Wrote the summary.");
    },
  });
  await firstDrawn(page);
  await page.focus("#tabs [data-tab='tasks']");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.dataset.taskId !== undefined);
  await page.keyboard.press("Meta+2");
  await page.waitForFunction(() => document.getElementById("view")!.dataset.tab === "review" && (document.activeElement as HTMLElement | null)?.matches(".row") === true);
  const landed = Date.now();
  await page.keyboard.press("Enter");
  const pressed = Date.now() - landed;
  await page.waitForSelector("#view .row[aria-selected='true']", { timeout: 2_000 });
  assert.ok(pressed < 400, `Return came right after the switch (${pressed} ms)`);
});

/** Review with two reminders waiting, the second opened by the keys, with the keys in it. */
async function secondReminderOpen(t: test.TestContext, tasks = false): Promise<Page> {
  const { page } = await launchWithReminders(t, {
    prepare: tasks
      ? (s) => {
          const day = today(new Date());
          for (const title of ["Call the bank", "Write the update", "Water the plants"]) s.addTask(YOU, { title, due: day });
        }
      : undefined,
    reminders: async (store) => {
      const run = unwatchedRunOn(store, "Plan the week");
      await waitingReminder(store, run, "personal", { title: "Pick up the cake", day: TOMORROW });
      await waitingReminder(store, run, "personal", { title: "Take the bins out", day: TOMORROW });
    },
  });
  await firstDrawn(page);
  await page.click("#tabs [data-tab='review']");
  await page.waitForFunction(() => document.getElementById("view")!.dataset.tab === "review");
  await page.focus("#tabs [data-tab='review']");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.locator("#detail-reminder .reminder-open").waitFor({ state: "visible" });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.dataset.focusKey?.startsWith("approve:reminder-") === true);
  await page.waitForTimeout(700);
  return page;
}

test("B40R-5: Escape from an opened reminder, then Return at once, opens it again", async (t) => {
  const page = await secondReminderOpen(t);
  await page.keyboard.press("Escape");
  await page.locator("#detail-reminder .reminder-open").waitFor({ state: "detached" });
  await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.dataset.reminderId !== undefined);
  const back = Date.now();
  await page.keyboard.press("Enter");
  const pressed = Date.now() - back;
  await page.locator("#detail-reminder .reminder-open").waitFor({ state: "visible", timeout: 2_000 });
  assert.ok(pressed < 400, `Return came right after Escape (${pressed} ms)`);
});

test("B40R-5: Command-1 from an opened reminder puts the keys on the first row of Tasks, the list's Tab stop", async (t) => {
  const page = await secondReminderOpen(t, true);
  await page.keyboard.press("Meta+1");
  await page.waitForFunction(() => document.getElementById("view")!.dataset.tab === "tasks");
  await page.locator("#detail-reminder .reminder-open").waitFor({ state: "detached" });
  await page.waitForTimeout(400);
  const first = await page.evaluate(() => (document.querySelector("#view .row[data-task-id]") as HTMLElement | null)?.dataset.focusKey ?? "none");
  assert.equal(await keysOn(page), `li ${first}`, "the keys are on Tasks' first row, not the row at the reminder's old place");
});

test("B40R-9: a Space dropped in the pause whose key up never came doesn't swallow the next Space", async (t) => {
  const { page, store, ids } = await onLooksGood(t);
  await page.keyboard.press(" ");
  await page.waitForFunction((id) => (document.activeElement as HTMLElement | null)?.dataset.taskId === String(id), ids.second);
  // Space goes down inside the pause, then the window loses focus before it is let go.
  await page.evaluate(() => {
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
    window.dispatchEvent(new Event("blur"));
  });
  await page.waitForTimeout(700);
  const looksGood = page.locator(`.row[data-task-id='${ids.second}'] .row-looks-good`);
  await looksGood.focus();
  await page.waitForTimeout(700);
  await page.keyboard.press(" ");
  const inReview = () => store.listTasks(YOU, { status: ["done", "dropped"], order: "finished", review: today(new Date()), limit: 10 }).some((task) => task.id === ids.second);
  await eventually(() => !inReview(), 3_000, "the next Space on Looks good clears that task from Review");
});

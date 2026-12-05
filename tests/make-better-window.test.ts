// What the code read of Batch 8 found in the window,
// each fault as a test that failed before its fix:
// - M-1 and M-14: notes or a title typed and not left are kept when the
//   window closes or the app quits, and a box already saved by leaving it
//   isn't saved twice. Its review's B8R-2: a day typed in Due or Defer until
//   is kept the same way, and one it can't read is left as it was.
// - M-9: Command-Z after Reopen takes the Reopen back, not the change before it.
//   B8R-1: once an agent has written on the task, it takes back none of it.
// - M-11: Clear all clears what Review showed, not what arrived after it was
//   drawn, and still clears marks too old to show.
// The window is hidden, on a throwaway data folder, and never takes the Mac's focus.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { reviewAnswer } from "../src/main/review.ts";
import { dayFromWords } from "../src/renderer/edit/days.ts";
import type { Store } from "../src/store/index.ts";
import { DAY, ownSession, scratchStore, window as IN_THE_WINDOW } from "./helpers/store-setup.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { inSession, OWN, readFinished, waitForFinished } from "./window-agents-helpers.ts";
import { chooseMenu, CLI, noticeSays, openTask, storeHas, taskIn, TODAY } from "./window-edit-helpers.ts";

// M-1 and M-14 ------------------------------------------------------------------

/** What the main process does when the person closes the window (Close Window) or quits (Brega > Quit). */
async function closeOrQuit(app: ElectronApplication, how: "close" | "quit"): Promise<void> {
  await app
    .evaluate(({ app, BrowserWindow }, how) => {
      if (how === "quit") app.quit();
      else BrowserWindow.getAllWindows()[0]!.close();
    }, how)
    .catch(() => undefined); // A quit can end the app before it answers.
}

/** Open T-1 and type `typed` at the end of its title or notes, leaving the keys in the box. */
async function typeInto(page: Page, part: "title" | "notes", typed: string): Promise<void> {
  await openTask(page, 1);
  const box = page.locator(`#detail-fields .edit-${part}`);
  await box.click();
  await box.press("End");
  await box.pressSequentially(typed);
}

/** The trail's lines about T-1's notes. */
const notesLines = (store: Store) => store.trail(CLI, 1).filter((line) => /notes/i.test(line.text));

for (const [part, typed, how, kept] of [
  ["notes", "Book the parador.", "close", "Book the parador."],
  ["notes", "Book the parador.", "quit", "Book the parador."],
  ["title", " and the ferry", "close", "Plan the trip and the ferry"],
] as const) {
  test(`${part === "notes" ? "notes typed and not left are" : "a title typed and not left is"} kept when ${how === "close" ? "the window closes" : "the app quits"}`, async (t) => {
    const { app, page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Plan the trip", due: TODAY }) });
    await typeInto(page, part, typed);
    assert.notEqual(taskIn(store, 1)[part], kept, "not saved while the person types");
    await closeOrQuit(app, how);
    await storeHas(store, 1, (task) => task[part] === kept, `the ${part} typed to be kept`);
    if (part === "notes") assert.equal(notesLines(store).length, 1, "one line on the trail for it");
  });
}

// B8R-2: a day typed in Due or Defer until and not left is kept too; one it can't read is left as it was.
for (const [label, part, typed, how] of [
  ["Due", "due", "tomorrow", "close"],
  ["Due", "due", "tomorrow", "quit"],
  ["Defer until", "deferUntil", "fri", "close"],
  ["Defer until", "deferUntil", "fri", "quit"],
] as const) {
  test(`B8R-2: a day typed in ${label} and not left is kept when ${how === "close" ? "the window closes" : "the app quits"}`, async (t) => {
    const { app, page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Plan the trip", due: TODAY }) });
    await openTask(page, 1);
    await page.locator(`#detail-fields .edit-day[aria-label="${label}"]`).fill(typed);
    const kept = dayFromWords(typed, TODAY)!;
    assert.notEqual(taskIn(store, 1)[part], kept, "not saved while the person types");
    await closeOrQuit(app, how);
    await storeHas(store, 1, (task) => task[part] === kept, `the day typed in ${label} to be kept`);
    assert.equal(taskIn(store, 1)[part === "due" ? "deferUntil" : "due"], part === "due" ? null : TODAY, "the other day is as it was");
  });
}

test("B8R-2: a day typed in Due that isn't a day is left as it was when the window closes", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Plan the trip", due: TODAY }) });
  await openTask(page, 1);
  await page.locator('#detail-fields .edit-day[aria-label="Due"]').fill("someday");
  const lines = store.trail(CLI, 1).length;
  await closeOrQuit(app, "close");
  await eventually(() => app.windows().length === 0, 5_000, "the window to close");
  await new Promise((resolve) => setTimeout(resolve, 500)); // Time for a save, had one been sent.
  assert.equal(taskIn(store, 1).due, TODAY);
  assert.equal(store.trail(CLI, 1).length, lines, "nothing new on the trail");
});

test("notes saved by leaving the box aren't saved again when the window closes", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Plan the trip", due: TODAY }) });
  await typeInto(page, "notes", "Book the parador.");
  await page.locator("#detail-fields .edit-notes").blur();
  await storeHas(store, 1, (task) => task.notes === "Book the parador.", "the notes saved by leaving the box");
  await closeOrQuit(app, "close");
  await eventually(() => app.windows().length === 0, 5_000, "the window to close");
  assert.deepEqual(notesLines(store).map((line) => line.text), ["Added notes."]);
});

test("notes left and the window closed in one step are saved once", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Plan the trip", due: TODAY }) });
  await typeInto(page, "notes", "Book the parador.");
  // Leaving the box sends its save; the window closes before the store answers.
  await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    await w.webContents.executeJavaScript("document.activeElement.blur()");
    w.close();
  });
  await storeHas(store, 1, (task) => task.notes === "Book the parador.", "the notes to be kept");
  await eventually(() => app.windows().length === 0, 5_000, "the window to close");
  assert.deepEqual(notesLines(store).map((line) => line.text), ["Added notes."]);
});

// M-9 ---------------------------------------------------------------------------

test("Command-Z after Reopen takes the Reopen back: done again, by you, and not back in Review", async (t) => {
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(CLI, { title: "Buy stamps", due: TODAY });
      const post = s.addTask(CLI, { title: "Draft the post" }).id;
      const { session } = s.startSession(IN_THE_WINDOW, post, "writer");
      s.finishTask(inSession(session), post, "Wrote the first draft.");
    },
  });
  await page.waitForSelector("#view section.group", { state: "attached" });
  await page.click(".row[data-task-id='1'] .row-done"); // The person ticks T-1 done,
  await storeHas(store, 1, (task) => task.status === "done", "T-1 done");
  await page.click(".tab[data-tab='review']");
  await waitForFinished(page, (rows) => rows.some((row) => row.id === 2), "T-2 in Review");
  await page.click(".row[data-task-id='2'] .row-reopen"); // then reopens T-2, which Writer finished,
  await noticeSays(page, 'Reopened "Draft the post". It is back on your list.');
  assert.deepEqual(
    (({ status, who, suggestedAgent }) => ({ status, who, suggestedAgent }))(taskIn(store, 2)),
    { status: "open", who: null, suggestedAgent: "writer" },
  );

  await chooseMenu(app, "undo"); // then presses Command-Z.
  await noticeSays(page, 'Undid reopening "Draft the post".');
  const back = await storeHas(store, 2, (task) => task.status === "done", "T-2 done again");
  assert.deepEqual(
    [back.who, back.suggestedAgent, back.toReview, back.finishedBy?.kind],
    ["writer", null, false, "you"],
    "as it was, done by you, and not back in Review: only an agent's finish puts a task there",
  );
  assert.equal(taskIn(store, 1).status, "done", "T-1, ticked before, stays done");

  // The next Command-Z takes back the tick before it.
  await chooseMenu(app, "undo");
  await noticeSays(page, 'Undid marking "Buy stamps" done.');
  await storeHas(store, 1, (task) => task.status === "open", "T-1 open again");
});

test("B8R-1: Command-Z after Reopen undoes none of it once an agent has written on the task, and says so", async (t) => {
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => {
      const post = s.addTask(CLI, { title: "Draft the post" }).id;
      const { session } = s.startSession(IN_THE_WINDOW, post, "writer");
      s.finishTask(inSession(session), post, "Wrote the first draft.");
    },
  });
  await page.waitForSelector("#view section.group", { state: "attached" });
  await page.click(".tab[data-tab='review']");
  await waitForFinished(page, (rows) => rows.some((row) => row.id === 1), "T-1 in Review");
  await page.click(".row[data-task-id='1'] .row-reopen"); // The person reopens T-1, which Writer finished,
  await noticeSays(page, 'Reopened "Draft the post". It is back on your list.');
  store.addTrailLine(OWN, 1, "Read the draft again."); // an agent writes on it,
  const lines = store.trail(CLI, 1).length;

  await chooseMenu(app, "undo"); // and they press Command-Z.
  await noticeSays(page, 'Nothing to undo: "Draft the post" has changed since.');
  const now = taskIn(store, 1);
  assert.deepEqual(
    [now.status, now.who, now.suggestedAgent],
    ["open", null, "writer"],
    "still open, still the person's, and Writer still suggested: neither half undone",
  );
  assert.equal(store.trail(CLI, 1).length, lines, "nothing new on the trail");
});

// M-11 --------------------------------------------------------------------------

/** Three tasks an agent finished: T-1 and T-2 now, T-3 later. */
function threeFinished(store: Store): void {
  for (const title of ["One", "Two", "Three"]) store.addTask(CLI, { title });
  store.finishTask(OWN, 1, "Did one.");
  store.finishTask(OWN, 2, "Did two.");
}

test("Clear all clears only what Review showed: a task finished after it was drawn stays to look at", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: threeFinished });
  await page.waitForSelector("#view section.group", { state: "attached" });
  await page.click(".tab[data-tab='review']");
  await waitForFinished(page, (rows) => rows.length === 2, "two in Review");

  // Hold back the main process's "something changed" for a moment, so the
  // window can't draw again before the person presses: the gap the fault lives in.
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]!.webContents;
    const send = contents.send.bind(contents);
    contents.send = (channel: string, ...args: unknown[]) => {
      if (channel !== "tasks:changed") send(channel, ...args);
    };
  });
  store.finishTask(OWN, 3, "Did three.");
  await new Promise((resolve) => setTimeout(resolve, 1_500)); // The main process has seen it.
  assert.deepEqual((await readFinished(page)).rows.map((row) => row.id), [2, 1], "the window still shows two");

  await page.click(".review-clear-all");
  await noticeSays(page, /^Cleared 2 tasks\. They are still in Done\.$/);
  await waitForFinished(page, (rows) => rows.length === 1, "Review drawn again");
  assert.deepEqual((await readFinished(page)).rows.map((row) => row.id), [3], "T-3 is still there to look at");
  assert.deepEqual([1, 2, 3].map((id) => taskIn(store, id).toReview), [false, false, true]);
});

test("Clear all also clears marks too old to show in Review, and counts only what it showed", (t) => {
  const { store, clock } = scratchStore(t);
  const old = store.addTask(IN_THE_WINDOW, { title: "Old one" }).id;
  store.finishTask(ownSession, old, "Did it long ago.");
  clock.advance(15 * DAY); // Gone from Review by itself, its mark still set.
  for (const title of ["One", "Two", "Three"]) store.finishTask(ownSession, store.addTask(IN_THE_WINDOW, { title }).id, "Did it.");
  const [one, two, three] = [old + 1, old + 2, old + 3];

  for (const action of [
    { op: "clear-all" },
    { op: "clear-all", ids: one },
    { op: "clear-all", ids: [`T-${one}`] },
    { op: "clear-all", ids: [0] },
    { op: "clear-all", ids: [1.5] },
    { op: "clear-all", ids: [one], as: "someone else" },
  ]) {
    assert.deepEqual(reviewAnswer(store, action), { ok: false, code: "invalid", message: "That isn't something Review does." }, JSON.stringify(action));
  }
  assert.equal(taskIn(store, one).toReview, true, "nothing was cleared");

  // What it says (what it cleared comes back too, for Command-Z: tests/words-undo.test.ts).
  const said = (answer: ReturnType<typeof reviewAnswer>) => (answer.ok ? { ok: true, message: answer.message } : answer);
  // The window drew One and Two; Three arrived after.
  assert.deepEqual(said(reviewAnswer(store, { op: "clear-all", ids: [two, one] })), { ok: true, message: "Cleared 2 tasks. They are still in Done." });
  assert.deepEqual([old, one, two, three].map((id) => taskIn(store, id).toReview), [false, false, false, true]);
  // A task already cleared isn't counted again.
  assert.deepEqual(said(reviewAnswer(store, { op: "clear-all", ids: [one, three] })), { ok: true, message: "Cleared 1 task. It is still in Done." });
  assert.deepEqual(said(reviewAnswer(store, { op: "clear-all", ids: [] })), { ok: true, message: "Nothing to clear." });
});

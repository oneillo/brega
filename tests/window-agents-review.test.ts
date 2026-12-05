// Review's "Finished by agents" (spec, "Review"): each task with what the
// agent did, "Looks good" to clear one, "Clear all" to clear the lot without
// asking, and "Reopen" to put one back on your list. Saying you have looked
// works through the window and nowhere else.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { reviewAnswer } from "../src/main/review.ts";
import type { Store } from "../src/store/index.ts";
import { launchApp } from "./helpers/window.ts";
import { scratchStore } from "./helpers/store-setup.ts";
import { inSession, noticeSays, OWN, readFinished, waitForFinished, YOU } from "./window-agents-helpers.ts";
import { firstDrawn, group, readScreen, waitForScreen } from "./window-lists-screen.ts";

const LONG =
  "Found the warranty in the receipts folder, scanned both pages, saved them to Documents as warranty-dishwasher.pdf, and noted that it runs out next March, so a claim for the noisy pump should go in before then.";

/** Three tasks agents finished: one with a long note, one whose agent said what it did only on the trail, one dropped with nothing said. */
function finishedByAgents(store: Store): Record<"warranty" | "post" | "desks", number> {
  const warranty = store.addTask(YOU, { title: "Find the warranty" }).id;
  store.finishTask(OWN, warranty, LONG);
  const post = store.addTask(YOU, { title: "Draft the post" }).id;
  const { session } = store.startSession(YOU, post, "writer");
  store.addTrailLine(inSession(session), post, "Wrote the first draft. It needs your intro.");
  store.finishTask(inSession(session), post);
  const desks = store.addTask(YOU, { title: "Compare desks" }).id;
  store.dropTask(OWN, desks);
  return { warranty, post, desks };
}

async function openReview(page: Parameters<typeof readScreen>[0]) {
  await firstDrawn(page);
  await page.click(".tab[data-tab='review']");
  await waitForScreen(page, (s) => s.tab === "review", "Review");
}

test("each finished row says what the agent did, in two lines at most, cut short, with Looks good and Reopen", async (t) => {
  let ids = { warranty: 0, post: 0, desks: 0 };
  const { page } = await launchApp(t, { prepare: (store) => void (ids = finishedByAgents(store)) });
  await openReview(page);
  const finished = await readFinished(page);
  assert.deepEqual(
    finished.rows.map(({ title, said, saidInFull, buttons }) => ({ title, said, saidInFull, buttons })),
    [
      { title: "Compare desks", said: "Left no note.", saidInFull: "", buttons: ["Looks good", "Reopen"] },
      { title: "Draft the post", said: "Wrote the first draft. It needs your intro.", saidInFull: "Wrote the first draft. It needs your intro.", buttons: ["Looks good", "Reopen"] },
      { title: "Find the warranty", said: LONG, saidInFull: LONG, buttons: ["Looks good", "Reopen"] },
    ],
  );
  assert.equal(finished.clearAll, "Clear all");
  // The long one is two lines, cut short (Batch 10, F-10); the whole of it is on its tooltip and in the trail.
  const line = await page.evaluate((id) => {
    const said = document.querySelector<HTMLElement>(`.row[data-task-id='${id}'] .row-said`)!;
    const style = getComputedStyle(said);
    return { twoLines: style.webkitLineClamp === "2", cut: said.scrollHeight > said.clientHeight, height: said.getBoundingClientRect().height };
  }, ids.warranty);
  assert.deepEqual([line.twoLines, line.cut], [true, true]);
  assert.ok(line.height > 24 && line.height < 40, `two lines high (${line.height} pixels)`);
});

test("Looks good clears one: it leaves Review, stays in Done, and nothing about the task changes", async (t) => {
  let ids = { warranty: 0, post: 0, desks: 0 };
  const { page, store } = await launchApp(t, { prepare: (store) => void (ids = finishedByAgents(store)) });
  await openReview(page);
  const before = { task: store.getTask(YOU, ids.post), trail: store.trail(YOU, ids.post) };
  await page.click(`.row[data-task-id='${ids.post}'] .row-looks-good`);
  const after = await waitForFinished(page, (rows) => !rows.some((r) => r.id === ids.post), "the task to leave Review");
  assert.deepEqual(after.rows.map((r) => r.title), ["Compare desks", "Find the warranty"]);
  await noticeSays(page, /^Cleared "Draft the post"\. It is still in Done\.$/);
  assert.equal((await readScreen(page)).reviewCount, 2);
  assert.equal(await page.locator("#detail").isHidden(), true, "the button didn't open the task");

  const task = store.getTask(YOU, ids.post);
  assert.equal(task.toReview, false);
  assert.deepEqual({ ...task, toReview: true }, before.task, "only the mark changed");
  assert.deepEqual(store.trail(YOU, ids.post), before.trail, "looking adds nothing to the trail");

  await page.click(".tab[data-tab='done']");
  const done = await waitForScreen(page, (s) => s.tab === "done", "Done");
  assert.ok(done.groups.flatMap((g) => g.rows).some((r) => r.id === ids.post), "still in Done, under its day (Batch 12, item 5)");
});

test("the buttons work from the keys too: Return on Looks good clears it and doesn't open the task", async (t) => {
  let ids = { warranty: 0, post: 0, desks: 0 };
  const { page, store } = await launchApp(t, { prepare: (store) => void (ids = finishedByAgents(store)) });
  await openReview(page);
  await page.focus(`.row[data-task-id='${ids.desks}'] .row-looks-good`);
  await page.keyboard.press("Enter");
  await waitForFinished(page, (rows) => !rows.some((r) => r.id === ids.desks), "the task to leave Review");
  assert.equal(store.getTask(YOU, ids.desks).toReview, false);
  assert.equal(await page.locator("#detail").isHidden(), true, "Return pressed the button, not the row");
  // The window may draw once more after the row leaves (the change, then the store's own notice of it), so wait for the keys to settle.
  await page
    .waitForFunction(() => document.activeElement?.closest(".row")?.querySelector(".row-title")?.textContent === "Draft the post", undefined, { timeout: 5_000 })
    .catch(() => undefined);
  const keys = await page.evaluate(() => document.activeElement?.closest(".row")?.querySelector(".row-title")?.textContent ?? null);
  assert.equal(keys, "Draft the post", "the keys go to the task now in its place");
});

test("a row's button keeps the keys while it works, so the redraw after it can pass them on", async (t) => {
  // The test above failed now and then under load. The button was disabled the moment it was pressed, and the page
  // takes the keys from a disabled button once it next lays itself out: when the answer came back after that, the
  // redraw found nothing holding the keys to pass on. Here the answer is held back on purpose: another program keeps
  // the tasks file busy for a moment, so the store waits its turn before it clears the task.
  let ids = { warranty: 0, post: 0, desks: 0 };
  const { page, store } = await launchApp(t, { prepare: (store) => void (ids = finishedByAgents(store)) });
  await openReview(page);
  const busy = new DatabaseSync(store.file);
  t.after(() => busy.isOpen && busy.close());
  busy.exec("BEGIN IMMEDIATE");
  setTimeout(() => busy.exec("ROLLBACK"), 600);
  const kept = await page.evaluate(async (id) => {
    const button = document.querySelector<HTMLButtonElement>(`.row[data-task-id='${id}'] .row-looks-good`)!;
    button.focus();
    button.click(); // What Return on it does.
    const once = button.disabled || button.getAttribute("aria-disabled") === "true";
    // The page lays itself out and takes a few turns while the answer is held back.
    for (let i = 0; i < 5; i += 1) {
      void button.getBoundingClientRect();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return { keys: document.activeElement === button, drawnAgain: !button.isConnected, once };
  }, ids.desks);
  assert.deepEqual(kept, { keys: true, drawnAgain: false, once: true }, "the button keeps the keys until the list is drawn again, and works once");
  await waitForFinished(page, (rows) => !rows.some((r) => r.id === ids.desks), "the task to leave Review");
  await page.waitForFunction(() => document.activeElement?.closest(".row")?.querySelector(".row-title")?.textContent === "Draft the post", undefined, { timeout: 5_000 });
  busy.close();
  assert.equal(store.getTask(YOU, ids.desks).toReview, false);
});

test("Clear all clears the lot without asking anything, and says they are still in Done", async (t) => {
  let ids = { warranty: 0, post: 0, desks: 0 };
  const { page, store } = await launchApp(t, { prepare: (store) => void (ids = finishedByAgents(store)) });
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  await openReview(page);
  await page.click(".review-clear-all");
  await waitForFinished(page, (rows) => rows.length === 0, "Review to empty");
  await noticeSays(page, /^Cleared 3 tasks\. They are still in Done\.$/);
  assert.deepEqual(dialogs, [], "nothing was asked");
  const screen = await readScreen(page);
  assert.deepEqual([screen.reviewCount, screen.empty], [null, "Nothing to review."]);
  for (const id of Object.values(ids)) {
    const task = store.getTask(YOU, id);
    assert.deepEqual([task.toReview, task.status === "done" || task.status === "dropped"], [false, true]);
  }
});

test("Clear all shows only when there is more than one to clear", async (t) => {
  const { page } = await launchApp(t, {
    prepare: (store) => void store.finishTask(OWN, store.addTask(YOU, { title: "Find the warranty" }).id, "Found it."),
  });
  await openReview(page);
  const finished = await readFinished(page);
  assert.deepEqual([finished.rows.length, finished.clearAll], [1, null]);
});

test("Reopen puts a finished task back on your list: open, yours, with the agent that did it suggested", async (t) => {
  let ids = { warranty: 0, post: 0, desks: 0 };
  const { page, store } = await launchApp(t, { prepare: (store) => void (ids = finishedByAgents(store)) });
  await openReview(page);
  const lines = store.trail(YOU, ids.post).length;
  await page.click(`.row[data-task-id='${ids.post}'] .row-reopen`);
  await waitForFinished(page, (rows) => !rows.some((r) => r.id === ids.post), "the task to leave Review");
  await noticeSays(page, /^Reopened "Draft the post"\. It is back on your list\.$/);

  const task = store.getTask(YOU, ids.post);
  assert.deepEqual(
    [task.status, task.who, task.suggestedAgent, task.toReview, task.finishedAt],
    ["open", null, "writer", false, null],
  );
  const added = store.trail(YOU, ids.post).slice(lines);
  assert.deepEqual(
    added.map((line) => [line.kind, line.by.kind, line.by.via]),
    [
      ["restored", "you", "window"],
      ["changed", "you", "window"],
    ],
    "by you, in the window",
  );

  // On your list: Mine, under No date.
  await page.click(".tab[data-tab='tasks']");
  const tasks = await waitForScreen(page, (s) => s.tab === "tasks", "Tasks");
  assert.equal(tasks.whose, "mine");
  assert.equal(group(tasks, "no_date").count, 1);

  // A task an agent in your own session finished was yours all along: only brought back.
  const warrantyLines = store.trail(YOU, ids.warranty).length;
  await page.click(".tab[data-tab='review']");
  await waitForScreen(page, (s) => s.tab === "review", "Review");
  await page.click(`.row[data-task-id='${ids.warranty}'] .row-reopen`);
  await waitForFinished(page, (rows) => !rows.some((r) => r.id === ids.warranty), "the warranty to leave Review");
  assert.deepEqual(store.trail(YOU, ids.warranty).slice(warrantyLines).map((l) => l.kind), ["restored"]);
});

test("the main process answers only Looks good, Clear all and Approve, as you in the window, and refuses anything else", (t) => {
  const { store } = scratchStore(t);
  const id = store.addTask(YOU, { title: "Find the warranty" }).id;
  store.finishTask(OWN, id, "Found it.");
  const other = store.addTask(YOU, { title: "Done by you" }).id;
  store.finishTask(YOU, other);

  for (const action of [
    null,
    "clear-all",
    [],
    { op: "approve" },
    { op: "approve", id: "T-1" },
    { op: "approve", id, as: "someone else" },
    { op: "looks-good" },
    { op: "looks-good", id: "T-1" },
    { op: "looks-good", id: 1.5 },
    { op: "looks-good", id: 0 },
    { op: "looks-good", id, as: "someone else" },
    { op: "clear-all" },
    { op: "clear-all", ids: [id], as: "someone else" },
  ]) {
    const answer = reviewAnswer(store, action);
    assert.deepEqual(answer, { ok: false, code: "invalid", message: "That isn't something Review does." }, JSON.stringify(action));
  }
  assert.equal(store.getTask(YOU, id).toReview, true, "nothing was cleared");

  // A task that isn't in Review is refused in plain words.
  const notMarked = reviewAnswer(store, { op: "looks-good", id: other });
  assert.deepEqual(notMarked, { ok: false, code: "invalid", message: `"Done by you" isn't waiting for you to look at it.` });
  assert.deepEqual(reviewAnswer(store, { op: "looks-good", id: 99 }).ok, false);
  // Approve (Batch 4) goes through the approval door, which refuses a task that isn't waiting.
  assert.deepEqual(reviewAnswer(store, { op: "approve", id }), { ok: false, code: "invalid", message: `"Find the warranty" isn't waiting for your OK.` });

  // What was cleared comes back with it, for Command-Z to put back (Batch 10, F-2).
  const looked = [{ id, updatedAt: store.getTask(YOU, id).updatedAt }];
  assert.deepEqual(reviewAnswer(store, { op: "looks-good", id }), { ok: true, message: 'Cleared "Find the warranty". It is still in Done.', looked });
  assert.deepEqual(reviewAnswer(store, { op: "clear-all", ids: [id] }), { ok: true, message: "Nothing to clear.", looked: [] });
});

test("saying you have looked has one way in: the window's main process", () => {
  // The window's own door (src/store/review.ts) is loaded only by the main
  // process's answer to the window. tests/store-doors.test.ts proves the
  // command line and the connector can't reach it at all.
  const src = resolve(import.meta.dirname, "..", "src");
  const door = join(src, "store", "review.ts");
  const loaders = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".ts"))
    .map((name) => join(src, name))
    .filter((file) =>
      [...readFileSync(file, "utf8").matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].some((m) => resolve(file, "..", m[1]!) === door),
    );
  assert.deepEqual(loaders.map((file) => relative(src, file)), [join("main", "review.ts")]);
});

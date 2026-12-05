// Where the keys go (Batch 11, builder K): after each thing the person does, the keys
// are somewhere the person can see, never nowhere. Return on the open task's row
// goes into its details (G-2). After Start, Approve, Clear all, the x that
// clears a day, Escape in a box, and a tab's key pressed from nowhere, the
// keys land on what took its place, or back where the person was (G-4). Return in
// Defer until keeps the keys there when the person came by Tab (G-5). Space on a
// link in the notes never changes them (G-1). Start's list keeps no ring
// after a pick with the pointer (G-19). The window stays hidden, on a
// throwaway data folder, with stand-ins for rex and claude.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { addDays, type Store } from "../src/store/index.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { unwatchedRun } from "./security-window-helpers.ts";
import { OWN } from "./window-agents-helpers.ts";
import { CLI, command, openTask, rowShown, storeHas, taskIn, TODAY } from "./window-edit-helpers.ts";

/** Whether the keys are on what `selector` finds. */
const keysOn = (page: Page, selector: string) => page.evaluate((s) => document.activeElement !== null && document.activeElement === document.querySelector(s), selector);
/** Wait for the keys on what `selector` finds. */
const keysTo = (page: Page, selector: string, what: string) => eventually(() => keysOn(page, selector), 5_000, `the keys on ${what}`);
/** Where the keys are, for a failure's message. */
const where = (page: Page) => page.evaluate(() => (document.activeElement === document.body ? "nowhere" : (document.activeElement?.outerHTML.slice(0, 120) ?? "nowhere")));
/** Let go of the keys: nothing in the window has them. */
const letGo = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
/** The task open in the pane, or null. */
const openId = (page: Page) => page.evaluate(() => (document.getElementById("detail")!.hidden ? null : Number(document.querySelector<HTMLElement>("#detail-fields .edit")?.dataset.taskId ?? -1)));
const row = (id: number) => `#view .row[data-task-id="${id}"]`;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Three tasks: T-1 and T-2 past due, T-3 today. */
const threeToday = (store: Store) => {
  store.addTask(CLI, { title: "Call the bank", due: addDays(TODAY, -2) });
  store.addTask(CLI, { title: "Pay the rent", due: addDays(TODAY, -1) });
  store.addTask(CLI, { title: "Book the flights", due: TODAY });
};

test("G-2 and G-4: Return on the open row goes into its details, on Start, and held down presses nothing; Start leaves the keys on Show in Rex; a pick with the pointer leaves no ring on Start's list, a pick by keys does", async (t) => {
  const stand = standIns(t);
  stand.claudeMode("wait");
  const { page, store } = await launchApp(t, { env: stand.env(), prepare: threeToday });
  await rowShown(page, 3);
  await letGo(page);

  // Down to T-1, Return opens it and the keys stay on its row; Return again goes in, on Start.
  await page.keyboard.press("ArrowDown");
  await keysTo(page, row(1), "T-1's row");
  await page.keyboard.press("Enter");
  await eventually(async () => (await openId(page)) === 1, 5_000, "T-1 open");
  await page.locator("#detail-start .start-button").waitFor({ state: "attached" });
  assert.ok(await keysOn(page, row(1)), "opening leaves the keys on the row");
  await page.keyboard.press("Enter");
  await keysTo(page, "#detail-start .start-button", "Start, the first action");
  // Escape comes back to the row, as from any button in the details.
  await page.keyboard.press("Escape");
  await keysTo(page, row(1), "T-1's row again");

  // Held down: the first Return opens it, the next goes in, and the repeats press nothing there.
  await page.keyboard.press("Enter");
  await eventually(async () => (await openId(page)) === 1, 5_000, "T-1 open again");
  await page.keyboard.down("Enter");
  await keysTo(page, "#detail-start .start-button", "Start, Return held");
  for (let i = 0; i < 4; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  // Space on the open row no longer goes in: since Batch 13 (item 1) it ticks
  // the task, once however long it is held (tests/list-one-stop.test.ts).
  await pause(300);
  assert.equal(store.sessions(CLI, { taskId: 1 }).length, 0, "a held Return started nothing");
  assert.equal(stand.rexCalls().length, 0, "nothing reached Rex");

  // Return on Start: the agent starts, and the keys go to Show in Rex, in its place.
  await page.keyboard.press("Enter");
  await eventually(() => store.sessions(CLI, { taskId: 1 }).length === 1, 10_000, "a session on T-1");
  await keysTo(page, "#detail-start .start-show", `Show in Rex (they are ${await where(page)})`);

  // Start's list, on T-2: a pick by keys keeps its ring, a pick with the pointer doesn't.
  await page.keyboard.press("Escape");
  await page.keyboard.press("ArrowDown");
  await keysTo(page, row(2), "T-2's row");
  await page.keyboard.press("Enter");
  await eventually(async () => (await openId(page)) === 2, 5_000, "T-2 open");
  const pick = page.locator("#detail-start .start-pick-list");
  await pick.waitFor({ state: "attached" });
  const ring = () => page.evaluate(() => {
    const box = getComputedStyle(document.querySelector("#detail-start .start-pick")!);
    return `${box.outlineStyle} ${box.outlineWidth} ${box.boxShadow}`;
  });
  await letGo(page);
  const resting = await ring();
  const label = () => page.locator("#detail-start .start-button").textContent();

  await page.locator(row(2)).focus();
  await page.keyboard.press("Enter");
  await keysTo(page, "#detail-start .start-button", "Start on T-2");
  await page.keyboard.press("Tab");
  await keysTo(page, "#detail-start .start-pick-list", "Start's list, by Tab");
  await pick.selectOption("trainer");
  await eventually(async () => (await label()) === "Start with Trainer", 5_000, "Trainer picked by keys");
  await keysTo(page, "#detail-start .start-pick-list", "the list, after a pick by keys");
  assert.notEqual(await ring(), resting, "a pick by keys keeps the ring");

  // With the pointer: it presses on the list, the Mac's own menu picks (here, selectOption).
  const box = await pick.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await pick.dispatchEvent("pointerdown");
  await pick.focus();
  await pick.selectOption("writer");
  await eventually(async () => (await label()) === "Start with Writer", 5_000, "Writer picked with the pointer");
  await pause(200);
  assert.equal(await ring(), resting, "no ring after a pick with the pointer");
  stand.release();
});

test("G-4 and G-13: Approve leaves the keys on Start; keys on a task waiting for the person's OK say why nothing happened; Clear all leaves them on the first row left in Review, else the list", async (t) => {
  let waiting = 0;
  const stand = standIns(t);
  const { page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (s) => {
      for (const title of ["One", "Two"]) s.finishTask(OWN, s.addTask(CLI, { title }).id, `Did ${title.toLowerCase()}.`);
      waiting = s.addTask(unwatchedRun(s).run, { title: "Pay the visa fee" }).id;
    },
  });
  await page.waitForSelector("#view section.group", { state: "attached" });
  await letGo(page);
  await page.keyboard.press("Meta+Digit2");
  await rowShown(page, waiting);
  // From nowhere, a tab's key leaves the keys on the new list's first row.
  await eventually(() => page.evaluate(() => (document.activeElement as HTMLElement | null)?.matches("#view .row[data-task-id]") ?? false), 5_000, "the keys on a row in Review");

  // T on the waiting row: nothing changes, and the notice says why.
  await page.locator(row(waiting)).focus();
  await page.keyboard.press("t");
  await eventually(async () => (await page.locator("#notice").textContent())?.includes('"Pay the visa fee" waits for your OK. Approve it first.'), 5_000, "the notice for T");
  for (const key of ["Meta+Enter", "Meta+Backspace", "d"]) {
    await page.evaluate(() => document.getElementById("notice")!.replaceChildren());
    await page.keyboard.press(key);
    await eventually(async () => (await page.locator("#notice").textContent())?.includes("waits for your OK"), 5_000, `the notice for ${key}`);
  }
  assert.deepEqual([taskIn(store, waiting).status, taskIn(store, waiting).deferUntil, taskIn(store, waiting).waitingForOk], ["open", null, true], "nothing changed");

  // Opened, and Approve pressed by keys: the keys go to Start, now there.
  await page.keyboard.press("Enter");
  await eventually(async () => (await openId(page)) === waiting, 5_000, "the waiting task open");
  await page.evaluate(() => document.getElementById("notice")!.replaceChildren());
  await page.keyboard.press("Meta+KeyR");
  await eventually(async () => (await page.locator("#notice").textContent())?.includes("waits for your OK"), 5_000, "the notice for Command-R");
  assert.equal(store.sessions(CLI, { taskId: waiting }).length, 0, "nothing started");
  const approve = page.locator("#detail-fields .waiting-approve");
  await approve.focus();
  await page.keyboard.press("Enter");
  await storeHas(store, waiting, (x) => !x.waitingForOk, "approved");
  await keysTo(page, "#detail-start .start-button", `Start, after Approve (they are ${await where(page)})`);

  // Clear all, by keys: the first row left in Review.
  await page.keyboard.press("Escape");
  await page.locator("#view .review-clear-all").focus();
  await page.keyboard.press("Enter");
  await storeHas(store, 1, (x) => !x.toReview, "cleared");
  // The waiting task was approved, so Review is empty now: the keys wait in the list.
  await keysTo(page, "#view", `the list, after Clear all with nothing left (they are ${await where(page)})`);
  stand.release();
});

test("G-4: Clear all leaves the keys on the first row left in Review", async (t) => {
  let waiting = 0;
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      for (const title of ["One", "Two"]) s.finishTask(OWN, s.addTask(CLI, { title }).id, `Did ${title.toLowerCase()}.`);
      waiting = s.addTask(unwatchedRun(s).run, { title: "Pay the visa fee" }).id;
    },
  });
  await page.waitForSelector("#view section.group", { state: "attached" });
  await page.click(".tab[data-tab='review']");
  await page.locator("#view .review-clear-all").focus();
  await page.keyboard.press("Enter");
  await storeHas(store, 1, (x) => !x.toReview, "cleared");
  await keysTo(page, row(waiting), `the waiting row, left in Review (they are ${await where(page)})`);
});

test("G-4, G-5 and G-1: the x that clears a day leaves the keys in its box; Escape in a box of the details goes back to the task's row; Return in Defer until stays when the person came by Tab; Space on a link changes nothing", async (t) => {
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(CLI, { title: "Renew the lease", due: TODAY, deferUntil: TODAY, notes: "Ask first.\nSee https://example.com/lease too." });
      s.addTask(CLI, { title: "Water the plants", due: TODAY });
    },
  });
  await openTask(page, 1);
  const pane = page.locator("#detail-fields");

  // The x beside Defer until: cleared, and the keys in the empty box.
  await pane.locator(".edit-field-defer .edit-clear").focus();
  await page.keyboard.press("Enter");
  await storeHas(store, 1, (x) => x.deferUntil === null, "Defer until cleared");
  await keysTo(page, "#detail-fields .edit-field-defer .edit-day", `the empty Defer until box (they are ${await where(page)})`);
  assert.equal(await pane.locator(".edit-field-defer .edit-day").inputValue(), "");

  // Escape in each box: the keys on the task's row, and the task still open.
  const boxes: [string, string][] = [
    ["the title", "#detail-fields .edit-title"],
    ["Due", "#detail-fields .edit-field-due .edit-day"],
    ["Who", "#detail-fields .edit-field-who select"],
    ["Suggested agent", "#detail-fields .edit-field-suggested select"],
    ["the notes, read", "#detail-fields .edit-notes-read"],
    ["Start's list", "#detail-start .start-pick-list"],
  ];
  for (const [name, selector] of boxes) {
    await page.locator(selector).focus();
    await page.keyboard.press("Escape");
    await keysTo(page, row(1), `the row, after Escape in ${name} (they are ${await where(page)})`);
    assert.equal(await openId(page), 1, `the task stays open after Escape in ${name}`);
  }
  // The notes, as a box: Escape keeps what was typed (Batch 10, F-1) and goes back to the row.
  await page.locator("#detail-fields .edit-notes-read").focus();
  await page.keyboard.press("Enter");
  await keysTo(page, "#detail-fields .edit-notes", "the notes' box");
  await page.keyboard.press("Escape");
  await keysTo(page, row(1), `the row, after Escape in the notes' box (they are ${await where(page)})`);

  // Space on a link in the notes: nothing opens to type in, and nothing is saved.
  const lines = store.trail(CLI, 1).length;
  const link = page.locator("#detail-fields .edit-notes-read .note-link");
  await link.focus();
  await page.keyboard.press("Space");
  await pause(150);
  assert.ok(await keysOn(page, "#detail-fields .edit-notes-read .note-link"), `the link keeps the keys (they are ${await where(page)})`);
  await page.keyboard.press("Escape");
  await keysTo(page, row(1), "the row, after Escape on the link");
  await pause(300);
  assert.equal(taskIn(store, 1).notes, "Ask first.\nSee https://example.com/lease too.", "the notes are as they were");
  assert.equal(store.trail(CLI, 1).length, lines, "nothing new on the trail");

  // Return in Due saves the day and keeps the keys there. Defer until, by Tab from the title, now does the same.
  const due = page.locator("#detail-fields .edit-field-due .edit-day");
  await due.fill("tomorrow");
  await page.keyboard.press("Enter");
  await storeHas(store, 1, (x) => x.due === addDays(TODAY, 1), "Due by Return");
  assert.ok(await keysOn(page, "#detail-fields .edit-field-due .edit-day"), "Return in Due keeps the keys");
  await page.locator("#detail-fields .edit-title").focus();
  await page.keyboard.press("Tab");
  await keysTo(page, "#detail-fields .edit-field-defer .edit-day", "Defer until, by Tab");
  await page.keyboard.type(addDays(TODAY, 2));
  await page.keyboard.press("Enter");
  await storeHas(store, 1, (x) => x.deferUntil === addDays(TODAY, 2), "deferred by Return");
  await pause(200);
  assert.ok(await keysOn(page, "#detail-fields .edit-field-defer .edit-day"), `Return in Defer until, reached by Tab, keeps the keys (they are ${await where(page)})`);

  // With D: Return gives them back to the list, as before. T-2's row has them; T-2 leaves the list, so they wait in it (Batch 10, F-4).
  await page.locator(row(2)).click();
  await eventually(async () => (await openId(page)) === 2, 5_000, "T-2 open");
  await page.keyboard.press("d");
  await keysTo(page, "#detail-fields .edit-field-defer .edit-day", "Defer until, by D");
  await page.keyboard.type(addDays(TODAY, 4));
  await page.keyboard.press("Enter");
  await storeHas(store, 2, (x) => x.deferUntil === addDays(TODAY, 4), "T-2 deferred");
  await keysTo(page, "#view", "the list, where T-2 was");
});

test("G-4: Escape in Add a task or Search takes the keys back where they were, else to the list; a tab's key from nowhere lands on the new list's row", async (t) => {
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => {
      threeToday(s);
      s.finishTask(CLI, s.addTask(CLI, { title: "Renew passports", due: TODAY }).id);
      s.addTask(CLI, { title: "Draft the newsletter", who: "claude", due: TODAY });
    },
  });
  await rowShown(page, 3);
  await page.locator(row(2)).focus();

  // Add a task from a row, Escape: back on the row.
  await command(app, "quick-add");
  await keysTo(page, ".quick-add-input", "Add a task");
  await page.keyboard.press("Escape");
  await keysTo(page, row(2), `T-2's row, after Escape in Add a task (they are ${await where(page)})`);

  // Search from a row, words typed, Escape: the list back as it was, and the keys on the row.
  await page.locator(row(3)).focus();
  await command(app, "search");
  await page.keyboard.type("bank");
  await page.locator(`.group[data-group="found"] ${row(1).replace("#view ", "")}`).waitFor({ state: "attached" });
  await page.keyboard.press("Escape");
  await keysTo(page, row(3), `T-3's row, after Escape in Search (they are ${await where(page)})`);

  // From nowhere: Escape in Add a task leaves the keys in the list, on the row Tab reaches.
  await letGo(page);
  await command(app, "quick-add");
  await keysTo(page, ".quick-add-input", "Add a task, from nowhere");
  await page.keyboard.press("Escape");
  await keysTo(page, row(3), `the row Tab reaches, after Escape from nowhere (they are ${await where(page)})`);

  // A tab's key from nowhere: the new list's row.
  for (const [key, id, what] of [["Meta+Digit4", 4, "Done"], ["Meta+Digit1", 1, "Tasks"], ["Alt+Meta+Digit2", 5, "Agents"]] as const) {
    await letGo(page);
    await page.keyboard.press(key);
    await keysTo(page, row(id), `${what}'s row, from nowhere (they are ${await where(page)})`);
  }
  assert.equal(taskIn(store, 1).status, "open");
});

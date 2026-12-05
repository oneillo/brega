// Changing a task in place: every part the person can change, clearing them, a
// refusal said plainly, a field being typed in surviving an agent's change,
// deferring with one key, and finish, drop and bring back.
import test from "node:test";
import assert from "node:assert/strict";
import { weekdayOf } from "../src/days.ts";
import { dayFromWords } from "../src/renderer/edit/days.ts";
import { addDays, databaseFile, openStore, WEEKDAYS } from "../src/store/index.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { ownSession as AGENT } from "./helpers/store-setup.ts";
import {
  CLI,
  findAndOpen,
  focused,
  IN_WINDOW,
  lastLine,
  notice,
  noticeSays,
  openTask,
  rowOf,
  storeHas,
  taskIn,
  TODAY,
  TOMORROW,
} from "./window-edit-helpers.ts";

test("every part of a task changes in place, each recorded as you in the window", async (t) => {
  const { page, store } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (s) => void s.addTask(CLI, { title: "Plan the trip", due: TODAY }),
  });
  await openTask(page, 1);
  const pane = page.locator("#detail-fields");

  await pane.locator(".edit-title").fill("Plan the trip to Ponce");
  await pane.locator(".edit-title").press("Enter");
  await storeHas(store, 1, (x) => x.title === "Plan the trip to Ponce", "the title");
  // The title box wraps a long title so it shows whole (security review, W-2), but a short one is one line high, and Return starts no new line.
  assert.equal(await pane.locator(".edit-title").inputValue(), "Plan the trip to Ponce");
  assert.equal(await pane.locator(".edit-title").evaluate((el) => el.getBoundingClientRect().height), 32);

  await pane.locator(".edit-notes").fill("Book the parador.\nAsk about the ferry.");
  await pane.locator(".edit-notes").blur();
  await storeHas(store, 1, (x) => x.notes === "Book the parador.\nAsk about the ferry.", "the notes");

  const friday = dayFromWords("fri", TODAY)!;
  await pane.getByLabel("Due", { exact: true }).fill("fri");
  await pane.getByLabel("Due", { exact: true }).press("Enter");
  await storeHas(store, 1, (x) => x.due === friday, "the due day");

  const later = addDays(TODAY, 3);
  await pane.getByLabel("Defer until", { exact: true }).fill(later);
  await pane.getByLabel("Defer until", { exact: true }).press("Enter");
  await storeHas(store, 1, (x) => x.deferUntil === later, "the defer day");

  // Every 2 weeks on Mondays and Thursdays, and on Fridays: every week
  // starts on the due day's weekday (Batch 26, S-13; before, on no day).
  await pane.getByLabel("Repeat").selectOption("week");
  await storeHas(store, 1, (x) => x.repeat?.every === "week", "a weekly repeat");
  await pane.getByLabel("How many").fill("2");
  await pane.getByLabel("How many").press("Enter");
  await storeHas(store, 1, (x) => x.repeat?.interval === 2, "every 2 weeks");
  await pane.locator('.edit-repeat-day[data-weekday="mon"]').click();
  await pane.locator('.edit-repeat-day[data-weekday="thu"]').click();
  const repeating = await storeHas(store, 1, (x) => x.repeat?.weekdays?.length === 3, "the days");
  assert.deepEqual(repeating.repeat, { every: "week", interval: 2, weekdays: ["mon", "thu", "fri"] });

  // Agents: picked from the agents on this Mac, named as the window names them (Batch 7, R-2).
  await pane.getByLabel("Suggested agent", { exact: true }).selectOption({ label: "Writer" });
  await storeHas(store, 1, (x) => x.suggestedAgent === "writer", "the suggested agent");
  await pane.getByLabel("Who", { exact: true }).selectOption({ label: "Writer" });
  await storeHas(store, 1, (x) => x.who === "writer", "who");

  // Title, notes, due, defer, repeat (weekly, every 2, Mondays, Thursdays), suggested agent, who: one line each.
  const lines = store.trail(CLI, 1).filter((line) => line.kind === "changed");
  assert.equal(lines.length, 10);
  for (const line of lines) assert.deepEqual(line.by, IN_WINDOW);
});

test("clearing a part is easy, and nothing but the title is required", async (t) => {
  const { page, store } = await launchApp(t, {
    prepare: (s) =>
      void s.addTask(CLI, {
        title: "Water the ferns",
        notes: "The ones on the balcony",
        due: TODAY,
        deferUntil: addDays(TODAY, -2),
        repeat: { every: "day", interval: 3, weekdays: null },
        who: "trainer",
        suggestedAgent: "trainer",
      }),
  });
  await findAndOpen(page, "ferns", 1);
  const pane = page.locator("#detail-fields");

  await pane.getByRole("button", { name: "Clear Defer until" }).click();
  await storeHas(store, 1, (x) => x.deferUntil === null, "no defer day");
  await pane.getByLabel("Due", { exact: true }).fill("");
  await pane.getByLabel("Due", { exact: true }).press("Enter");
  await storeHas(store, 1, (x) => x.due === null, "no due day");
  await pane.getByLabel("Repeat").selectOption("");
  await storeHas(store, 1, (x) => x.repeat === null, "no repeat");
  await pane.getByLabel("Who", { exact: true }).selectOption("");
  await storeHas(store, 1, (x) => x.who === null, "back to you");
  await pane.getByLabel("Suggested agent", { exact: true }).selectOption("");
  await storeHas(store, 1, (x) => x.suggestedAgent === null, "no suggestion");
  await pane.locator(".edit-notes").fill("");
  await pane.locator(".edit-notes").blur();
  const task = await storeHas(store, 1, (x) => x.notes === "", "no notes");
  assert.equal(task.title, "Water the ferns");
  assert.equal(task.status, "open");
});

test("a refused change is said plainly and changes nothing", async (t) => {
  const { page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Renew passports", due: TODAY }) });
  await openTask(page, 1);
  const pane = page.locator("#detail-fields");
  const before = JSON.stringify({ task: taskIn(store, 1), trail: store.trail(CLI, 1) });

  await pane.locator(".edit-title").fill("   ");
  await pane.locator(".edit-title").press("Enter");
  await noticeSays(page, "A task needs a title.");
  await pane.locator(".edit-title").blur();
  await eventually(async () => (await pane.locator(".edit-title").inputValue()) === "Renew passports", 5_000, "the title to show again");

  await pane.getByLabel("Due", { exact: true }).fill("someday");
  await pane.getByLabel("Due", { exact: true }).press("Enter");
  // Said under the box, which keeps what the person typed (Batch 10, F-15; details-day.test.ts).
  await eventually(async () => (await pane.locator(".edit-field-due .edit-day-bad").textContent()) === "Not a day. Try fri." && (await pane.locator(".edit-field-due .edit-day-bad").isVisible()), 5_000, "the line under Due");

  assert.equal(JSON.stringify({ task: taskIn(store, 1), trail: store.trail(CLI, 1) }), before);

  // A repeat's number out of range is said in the window's words, and put back.
  await pane.getByLabel("Repeat").selectOption("week");
  await storeHas(store, 1, (x) => x.repeat?.every === "week", "the weekly repeat");
  for (const typed of ["0", "150", "1.5"]) {
    await page.evaluate(() => void (document.getElementById("notice")!.textContent = ""));
    await pane.getByLabel("How many").fill(typed);
    await pane.getByLabel("How many").press("Enter");
    await noticeSays(page, "Repeat needs a whole number from 1 to 99.");
    await eventually(async () => (await pane.getByLabel("How many").inputValue()) === "1", 5_000, "the number put back");
    assert.doesNotMatch(await notice(page), /interval/, "no words written for agents");
    // On today's weekday, the due day's: every week starts on it (Batch 26, S-13; before, on no day).
    assert.deepEqual(taskIn(store, 1).repeat, { every: "week", interval: 1, weekdays: [WEEKDAYS[(weekdayOf(TODAY) + 6) % 7]] });
  }
});

test("what the person is typing survives an agent's change landing, and the parts they aren't typing in catch up", async (t) => {
  const { page, store, folder } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Draft the newsletter", due: TODAY }) });
  await openTask(page, 1);
  const pane = page.locator("#detail-fields");
  const title = pane.locator(".edit-title");
  await title.click();
  await title.press("End");
  await page.keyboard.type(" for December");

  const agent = openStore(databaseFile(folder));
  t.after(() => agent.close());
  agent.updateTask(AGENT, 1, { notes: "Three stories so far.", due: TOMORROW });
  await eventually(async () => (await pane.locator(".edit-notes").inputValue()) === "Three stories so far.", 5_000, "the agent's notes to show");
  await eventually(async () => /Fri|Sat|Sun|Mon|Tue|Wed|Thu/.test(await pane.getByLabel("Due", { exact: true }).inputValue()), 5_000, "the agent's due day");
  assert.equal(await title.inputValue(), "Draft the newsletter for December", "what the person typed is still there");
  assert.match(await focused(page), /edit-title/, "and still has the keys");

  // An agent changing the very part the person is typing in doesn't take it from them either.
  agent.updateTask(AGENT, 1, { title: "Draft the newsletter (agent)" });
  await eventually(() => store.trail(CLI, 1).length === 3, 5_000, "the agent's second change");
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  assert.equal(await title.inputValue(), "Draft the newsletter for December");
  await title.press("Enter");
  await storeHas(store, 1, (x) => x.title === "Draft the newsletter for December", "the person's title saved");
  assert.equal(taskIn(store, 1).notes, "Three stories so far.");
});

test("defer with one key: T for tomorrow, W for next week, D to type a day; keys in a text box are typing", async (t) => {
  const { page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Call the bank", due: TODAY }) });
  await openTask(page, 1);
  await page.keyboard.press("t");
  await storeHas(store, 1, (x) => x.deferUntil === TOMORROW, "deferred to tomorrow");
  await noticeSays(page, 'Deferred "Call the bank" until tomorrow.');
  assert.deepEqual(lastLine(store, 1).by, IN_WINDOW);

  await page.keyboard.press("w");
  await storeHas(store, 1, (x) => x.deferUntil === addDays(TODAY, 7), "deferred a week");

  await page.keyboard.press("d");
  assert.match(await focused(page), /edit-day/);
  const picked = addDays(TODAY, 10);
  await page.keyboard.type(picked);
  await page.keyboard.press("Enter");
  await storeHas(store, 1, (x) => x.deferUntil === picked, "deferred to the day the person picked");

  // In a text box, t and w are letters.
  await page.locator("#detail-fields .edit-title").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" tw");
  assert.equal(taskIn(store, 1).deferUntil, picked);
  assert.equal(await page.locator("#detail-fields .edit-title").inputValue(), "Call the bank tw");

  // The pane's buttons do the same with a click.
  await page.locator("#detail-fields").getByRole("button", { name: "Tomorrow" }).click();
  await storeHas(store, 1, (x) => x.deferUntil === TOMORROW, "deferred to tomorrow by the button");
});

test("finish, drop and bring back: the row's box and the pane's buttons, as you in the window", async (t) => {
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(CLI, { title: "Sweep the porch", due: TODAY });
      s.addTask(CLI, { title: "Fix the gate", due: TODAY });
    },
  });
  await rowOf(page, 1).locator(".row-done").click();
  await storeHas(store, 1, (x) => x.status === "done", "done from the box");
  await noticeSays(page, 'Marked "Sweep the porch" done.');

  // On a done task, the box brings it back.
  await page.locator(".search-input").fill("porch");
  const found = page.locator('.group[data-group="found"] .row[data-task-id="1"] .row-done');
  await eventually(() => found.isChecked(), 5_000, "the done task, ticked");
  await found.click();
  await storeHas(store, 1, (x) => x.status === "open", "brought back from the box");
  await page.locator(".search-input").fill("");

  await openTask(page, 2);
  // In the row of actions above the title (Batch 9, item 6).
  const pane = page.locator("#detail .task-actions");
  await pane.getByRole("button", { name: "Drop" }).click();
  await storeHas(store, 2, (x) => x.status === "dropped", "dropped");
  await noticeSays(page, 'Dropped "Fix the gate".');
  await pane.getByRole("button", { name: "Bring back" }).click();
  await storeHas(store, 2, (x) => x.status === "open", "brought back");
  await pane.getByRole("button", { name: "Mark done" }).click();
  await storeHas(store, 2, (x) => x.status === "done", "done from the pane");

  for (const id of [1, 2]) {
    const kinds = store.trail(CLI, id).filter((l) => l.kind !== "made");
    assert.ok(kinds.length > 0);
    for (const line of kinds) assert.deepEqual(line.by, IN_WINDOW);
  }
  assert.deepEqual(
    store.trail(CLI, 2).map((l) => l.kind),
    ["made", "dropped", "restored", "done"],
  );
});

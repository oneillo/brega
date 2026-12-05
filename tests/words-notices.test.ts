// Batch 10 (builder W): what the notices say after the person changes a task. Each
// names the task by its title, in quotes and cut short if long, never by a
// number the list never shows (F-7); says where a task went when it leaves
// the list (F-3, F-4, F-12); and says when a defer brings it back past due
// (F-38). The words are checked exactly, first as the functions say them,
// then in the real window, hidden, with stand-ins for rex and claude.
import test from "node:test";
import assert from "node:assert/strict";
import { addDays, type Task } from "../src/store/index.ts";
import { dayLabel } from "../src/renderer/edit/days.ts";
import { addedWords, deferredWords, named, noticeDay, whoWords, withoutNumbers } from "../src/renderer/edit/notices.ts";
import { forWindow, runningWords, startedWords } from "../src/main/said.ts";
import { FILE_STAYED_BUSY } from "../src/window/words.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { scratchStore, window as YOU } from "./helpers/store-setup.ts";
import { launchApp } from "./helpers/window.ts";
import { chooseMenu, CLI, noticeSays, openTask, rowOf, storeHas, TODAY, TOMORROW } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

const task = (parts: Partial<Task>) => ({ title: "Call the plumber", status: "open" as const, due: null, deferUntil: null, who: null, handoffAt: null, ...parts });

test("a notice names a task by its title in quotes, cut at a word with an ellipsis when long", () => {
  assert.equal(named("Water the plants"), '"Water the plants"');
  assert.equal(named("  Water   the plants "), '"Water the plants"', "spaces as the person reads them");
  assert.equal(named("Email Sam about the vendor renewals before the board meets"), '"Email Sam about the vendor renewals…"');
  assert.equal(named("Supercalifragilisticexpialidocious-and-more-and-more"), '"Supercalifragilisticexpialidocious-and…"', "a word longer than the cut is cut inside");
});

test("quick add says the group the task went to, as the list names it, and its day where the group holds many", () => {
  const mine = { tab: "tasks", whose: "mine", showDeferred: false } as const;
  const later = addDays(TODAY, 10);
  assert.equal(addedWords(task({ due: later }), TODAY, mine), `Added "Call the plumber" to Upcoming, due ${dayLabel(later, TODAY)}.`);
  assert.equal(addedWords(task({ due: TOMORROW }), TODAY, mine), 'Added "Call the plumber" to Tomorrow.');
  assert.equal(addedWords(task({ due: TODAY }), TODAY, mine), 'Added "Call the plumber" to Today.');
  assert.equal(addedWords(task({}), TODAY, mine), 'Added "Call the plumber" to No date.');
  assert.equal(addedWords(task({ due: addDays(TODAY, -1) }), TODAY, mine), 'Added "Call the plumber" to Past due, due yesterday.');
  // The list shows something else: where the person's tasks are too.
  assert.equal(addedWords(task({}), TODAY, { tab: "tasks", whose: "agents", showDeferred: false }), 'Added "Call the plumber" to No date in Mine.');
  assert.equal(addedWords(task({ due: TOMORROW }), TODAY, { tab: "done" }), 'Added "Call the plumber" to Tomorrow in Mine.');
  assert.equal(addedWords(task({}), TODAY, { search: "plumber" }), 'Added "Call the plumber" to No date in Mine.');
});

test("a defer says until when, and that it comes back past due when that is after its due day", () => {
  const monday = addDays(TODAY, 5);
  assert.equal(deferredWords(task({ deferUntil: TOMORROW }), TODAY), 'Deferred "Call the plumber" until tomorrow.');
  assert.equal(deferredWords(task({ deferUntil: monday }), TODAY), `Deferred "Call the plumber" until ${dayLabel(monday, TODAY)}.`);
  assert.equal(
    deferredWords(task({ due: TODAY, deferUntil: TOMORROW }), TODAY),
    'Deferred "Call the plumber" until tomorrow. It is due today, so it comes back past due.',
  );
  assert.equal(
    deferredWords(task({ due: TOMORROW, deferUntil: monday }), TODAY),
    `Deferred "Call the plumber" until ${dayLabel(monday, TODAY)}. It is due tomorrow, so it comes back past due.`,
  );
  assert.equal(
    deferredWords(task({ due: addDays(TODAY, -1), deferUntil: TOMORROW }), TODAY),
    'Deferred "Call the plumber" until tomorrow. It was due yesterday, so it comes back past due.',
    "past due already",
  );
  assert.equal(deferredWords(task({ due: monday, deferUntil: monday }), TODAY), `Deferred "Call the plumber" until ${dayLabel(monday, TODAY)}.`, "due that day: not late");
  assert.equal(deferredWords(task({ deferUntil: TODAY }), TODAY), null, "a day that has come hides nothing");
  assert.equal(deferredWords(task({}), TODAY), null);
  assert.equal(noticeDay(addDays(TODAY, -1), TODAY), "yesterday");
});

test("Who says where the task is now, and that an agent won't start on it by itself", () => {
  const label = (name: string) => (name === "money-helper" ? "Money helper" : name);
  assert.equal(
    whoWords({ who: null }, task({ title: "Pay the nanny", who: "money-helper" }), label),
    '"Pay the nanny" is now under Agents. Money helper won\'t start on it by itself: press Start.',
  );
  assert.equal(whoWords({ who: "money-helper" }, task({ title: "Pay the nanny" }), label), '"Pay the nanny" is now under Mine.');
  assert.equal(whoWords({ who: null }, task({ who: null }), label), null, "Who didn't change");
  assert.equal(whoWords({ who: null }, task({ title: "Pay the nanny", who: "writer", handoffAt: "2026-11-20T09:00:00.000Z" }), label), '"Pay the nanny" is now under Agents.');
});

test("a repeating task's next one is said without its number", () => {
  assert.equal(withoutNumbers("The next one is T-9, due Mon, Nov 16 (it repeats every week)."), "The next one is due Mon, Nov 16 (it repeats every week).");
  assert.equal(withoutNumbers("Its next one, T-2, was taken back too."), "Its next one was taken back too.");
  assert.equal(withoutNumbers("Its next one, T-12, stays: it was changed after it was made."), "Its next one stays: it was changed after it was made.");
});

test("the main process tells the window a task by its title and an agent by its label, with no task or session numbers", (t) => {
  const { store } = scratchStore(t);
  const bank = store.addTask(YOU, { title: "Call the bank" });
  assert.equal(forWindow(store, `${bank.ref} is already done.`), '"Call the bank" is already done.');
  assert.equal(forWindow(store, `${bank.ref} is done, so T-99 can't go next to it.`), '"Call the bank" is done, so that task can\'t go next to it.');
  assert.equal(forWindow(store, "Session S-3 has ended."), "Its session has ended.");
  assert.equal(forWindow(store, "Your tasks file stayed busy in another program for too long. Try again in a moment.", "busy"), FILE_STAYED_BUSY);
  assert.equal(forWindow(store, "Session S-3 hasn't opened in Rex yet."), "Its session hasn't opened in Rex yet.");
  assert.equal(startedWords("Writer", "Draft the blog intro", true), 'Started Writer on "Draft the blog intro" in Rex. It is now under Agents.');
  assert.equal(startedWords("Writer", "Draft the blog intro", false), 'Started Writer on "Draft the blog intro" in Rex.');
  const session = store.startSession(YOU, bank.id, "money-helper").session;
  assert.equal(session.agent, "money-helper");
  assert.equal(runningWords(store, bank.id), 'Money helper is already working on "Call the bank".');
});

test("in the window: add, done, undo, T, a day typed, Who and Start each say what happened to the task by its title", async (t) => {
  const stand = standIns(t);
  stand.claudeMode("wait");
  const ids = { plants: 0, bank: 0, passports: 0, nanny: 0, intro: 0 };
  const { app, page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (s) => {
      ids.plants = s.addTask(CLI, { title: "Water the plants", due: TODAY }).id;
      ids.bank = s.addTask(CLI, { title: "Call the bank", due: TODAY }).id;
      ids.passports = s.addTask(CLI, { title: "Renew the passports", due: TOMORROW }).id;
      ids.nanny = s.addTask(CLI, { title: "Pay the nanny" }).id;
      ids.intro = s.addTask(CLI, { title: "Draft the blog intro", due: TODAY }).id;
    },
  });
  await firstDrawn(page);

  // F-3: a task added to a closed group says where it went.
  const later = addDays(TODAY, 10);
  await page.fill(".quick-add-input", `Call the plumber ${later}`);
  await page.press(".quick-add-input", "Enter");
  await noticeSays(page, `Added "Call the plumber" to Upcoming, due ${dayLabel(later, TODAY)}.`);
  await page.fill(".quick-add-input", "Renew the car insurance");
  await page.press(".quick-add-input", "Enter");
  await noticeSays(page, 'Added "Renew the car insurance" to No date.');

  // F-7: done and its undo, by the title.
  await rowOf(page, ids.plants).locator(".row-done").click();
  await noticeSays(page, 'Marked "Water the plants" done.');
  await chooseMenu(app, "undo");
  await noticeSays(page, 'Undid marking "Water the plants" done.');
  await storeHas(store, ids.plants, (x) => x.status === "open", "the undo");

  // F-4 and F-38: T puts it off, and it was due today.
  await openTask(page, ids.bank);
  await page.keyboard.press("t");
  await noticeSays(page, 'Deferred "Call the bank" until tomorrow. It is due today, so it comes back past due.');

  // F-4 and F-38: a day typed in Defer until says the same.
  const monday = addDays(TODAY, 5);
  await page.click('.group[data-group="tomorrow"] .group-heading');
  await openTask(page, ids.passports);
  const defer = "#detail-fields input.edit-day[aria-label='Defer until']";
  await page.fill(defer, monday);
  await page.press(defer, "Tab");
  await noticeSays(page, `Deferred "Renew the passports" until ${dayLabel(monday, TODAY)}. It is due tomorrow, so it comes back past due.`);

  // F-12: Who set to an agent: under Agents, and nothing starts it.
  await page.click('.group[data-group="no_date"] .group-heading');
  await openTask(page, ids.nanny);
  await page.selectOption("#detail-fields select.edit-agent[aria-label='Who']", "money-helper");
  await noticeSays(page, '"Pay the nanny" is now under Agents. Money helper won\'t start on it by itself: press Start.');

  // F-4: Start takes it out of Mine, and the notice says where it went.
  await openTask(page, ids.intro);
  await page.click("#detail-start .start-button");
  await noticeSays(page, 'Started Writer on "Draft the blog intro" in Rex. It is now under Agents.');
  stand.release();
});

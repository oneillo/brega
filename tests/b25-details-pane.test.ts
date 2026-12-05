// Batch 25, a task's details (the details builder), in the real app with its
// window hidden, on a throwaway folder with the test agents:
// - F-3: under the name of a handed-back task's notes, how to answer it;
// - F-4: in a very wide window the column grows to about 100 characters a
//   line and sits in the middle of the pane, the top bar's tools over it;
// - F-8: days gone by on the trail and in "finished it" are dates, never a
//   bare weekday;
// - F-9: an old copy of the notes is folded under its first line, cut by "…";
// - F-25: Suggested agent's guess shows whole;
// - F-26: the waiting box speaks in plain words, no session or task numbers.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { HANDOFF_STARTER } from "../src/launch/handoffs.ts";
import { ANSWER_HOW } from "../src/renderer/edit/fields.ts";
import { foldWords, pastWords } from "../src/renderer/trail/words.ts";
import { openStore, today as todayOf, type Store } from "../src/store/index.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { launchApp } from "./helpers/window.ts";
import { findAndOpen } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";

const TODAY = todayOf(new Date());
const WEEKDAY = /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/;
const DAY_MS = 86_400_000;

test("F-8: a moment gone by is today, yesterday or a date, never a bare weekday", () => {
  const now = new Date(2026, 10, 12, 10, 0);
  const at = (d: number, h: number) => new Date(2026, 10, d, h).toISOString();
  assert.equal(pastWords(at(12, 9), now, "en-US"), "Today, 9:00 AM");
  assert.equal(pastWords(at(11, 19), now, "en-US"), "Yesterday, 7:00 PM");
  assert.equal(pastWords(at(9, 8), now, "en-US"), "Nov 9, 8:00 AM");
  assert.equal(pastWords(new Date(2025, 4, 1, 8).toISOString(), now, "en-US"), "May 1, 2025, 8:00 AM");
  assert.equal(pastWords("not a time", now, "en-US"), "");
});

test("F-9: an old copy of the notes is named by its first line with words", () => {
  assert.equal(foldWords("Flights: TAP from Boston.\nHotel near Alfama."), "Flights: TAP from Boston.");
  assert.equal(foldWords("\n   \n  Hotel near Alfama.  \nMore."), "Hotel near Alfama.");
  assert.equal(foldWords("   \n"), "The notes before");
  assert.equal([...foldWords("x".repeat(5_000))].length, 200, "never more than the line can show");
});

async function size(app: ElectronApplication, page: Page, width: number, height: number) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction(([w, h]) => document.body.clientWidth === w && document.body.clientHeight === h, [width, height]);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

/** Whether Suggested agent's words show whole in its box. */
const guessShown = (page: Page) =>
  page.evaluate(() => {
    const box = document.querySelector<HTMLSelectElement>("#detail .edit-field-suggested select")!;
    const s = getComputedStyle(box);
    const text = box.selectedOptions[0]!.textContent!;
    // The words as the page lays them out, in the box's font.
    const probe = document.createElement("span");
    probe.textContent = text;
    probe.style.cssText = `position: fixed; white-space: pre; font-family: ${s.fontFamily}; font-size: ${s.fontSize}; font-weight: ${s.fontWeight}; letter-spacing: ${s.letterSpacing}`;
    document.body.append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    const cell = box.closest(".edit-field")!.getBoundingClientRect();
    const r = box.getBoundingClientRect();
    const room = r.width - parseFloat(s.borderLeftWidth) - parseFloat(s.borderRightWidth) - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    return { text, fits: width <= room + 0.5, inCell: r.right <= cell.right + 0.5 };
  });

test("the details of a task: how to answer a hand-back, a wide window's column, past days, folded notes, the guess, the waiting box", async (t) => {
  const ids: Record<string, number> = {};
  const { app, page } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (store: Store) => {
      // F-3: Writer handed it back with a question.
      ids.back = store.addTask(YOU, { title: "Choose the newsletter's opening line", due: TODAY, notes: "Three openings in the draft." }).id;
      const { session } = store.startSession(YOU, ids.back, "writer");
      store.handBack({ kind: "started session", via: "connector", session }, ids.back, "Which of the three openings sounds like you?");
      store.endSession(YOU, session.id);
      ids.plain = store.addTask(YOU, { title: "Sweep the porch", due: TODAY }).id;
      // F-8: finished by an agent, and changed, three days ago.
      const then = openStore(store.file, { now: () => new Date(Date.now() - 3 * DAY_MS) });
      try {
        ids.finished = then.addTask(OWN, { title: "Compare three standing desks", due: TODAY }).id;
        then.finishTask(OWN, ids.finished, "Compared all three.");
      } finally {
        then.close();
      }
      // F-9: notes changed, the first line of one copy far longer than the line.
      ids.notes = store.addTask(YOU, { title: "Pack for the Lisbon trip", due: TODAY, notes: `Flights: ${"TAP from Boston on the 12th, back on the 20th, ".repeat(6)}` }).id;
      store.updateTask(YOU, ids.notes, { notes: "Flights: booked.\nHotel: near Alfama." });
      store.updateTask(YOU, ids.notes, { notes: "Flights: booked.\nHotel: near Alfama.\nTrain to Porto." });
      // F-25: words that match the financial advisor, the longest name Start can guess.
      ids.guess = store.addTask(YOU, { title: "Sort out the retirement savings budget and taxes", due: TODAY }).id;
      // F-26: made in a hand-off nobody watched.
      const inbox = store.addTask(YOU, { title: "Sort the inbox" });
      store.handOff(YOU, inbox.id, "claude");
      const run = store.startSession(HANDOFF_STARTER, inbox.id, "claude", { handoff: true }).session;
      ids.waiting = store.addTask({ kind: "started session", via: "connector", session: run }, { title: "Renew the passports" }).id;
    },
  });
  await firstDrawn(page);
  await size(app, page, 900, 640);

  // F-3: over the notes of the handed-back task, how to answer it; VoiceOver reads it with the notes. Not on another task.
  await findAndOpen(page, "opening line", ids.back!);
  const answer = await page.evaluate(() => {
    const line = document.querySelector<HTMLElement>("#detail .edit-answer-how");
    const label = document.querySelector("#detail .edit-field-notes .edit-label")!.getBoundingClientRect();
    const notes = document.querySelector("#detail .edit-field-notes textarea, #detail .edit-field-notes .edit-notes-read")!;
    const r = line?.getBoundingClientRect();
    return { text: line && r && r.height > 0 ? line.textContent : null, under: r ? r.top >= label.bottom && r.bottom <= notes.getBoundingClientRect().top : false, said: notes.getAttribute("aria-describedby") };
  });
  assert.deepEqual(answer, { text: ANSWER_HOW, under: true, said: "detail-answer-how" });
  // The guard's line about a run nobody watched is not touched: this run was watched, so there is none.
  await findAndOpen(page, "porch", ids.plain!);
  assert.equal(await page.locator("#detail .edit-answer-how").isVisible(), false, "no line on a task not handed back");

  // F-8: three days ago is a date, on the line over the agent's note and on the trail.
  await findAndOpen(page, "standing desks", ids.finished!);
  const past = await page.evaluate(() => ({
    finished: document.querySelector("#detail .finished-by-line")!.textContent!,
    trail: [...document.querySelectorAll("#detail-trail .trail-when")].map((el) => el.textContent!),
    // The facts line too, in the same pane (the reviewer's R-7).
    facts: [...document.querySelectorAll("#detail-facts .fact-time")].map((el) => el.textContent!),
  }));
  const threeAgo = pastWords(new Date(Date.now() - 3 * DAY_MS).toISOString(), new Date()).replace(/, [^,]*$/, "");
  assert.match(past.finished, new RegExp(`^Your session finished it ${threeAgo}, `), past.finished);
  // Made on the facts line; done is said once, under the row of actions, not there too (Batch 26, S-18; before, both).
  assert.ok(past.facts.length >= 1, `made on the facts line: ${past.facts.join(" | ")}`);
  for (const when of [past.finished, ...past.trail, ...past.facts]) assert.doesNotMatch(when, WEEKDAY, `"${when}" can't be read as a day ahead`);

  // F-9: each old copy folded under its first line, on one line, a long one cut by "…".
  await findAndOpen(page, "Lisbon", ids.notes!);
  await page.waitForSelector("#detail-trail summary.trail-fold-line");
  const folds = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#detail-trail .trail-fold-words")].map((w) => ({
      text: w.textContent,
      lines: Math.round(w.getBoundingClientRect().height / 16),
      cut: w.scrollWidth > w.clientWidth,
      ellipsis: getComputedStyle(w).textOverflow,
      name: w.closest("summary")!.textContent,
    })),
  );
  assert.equal(folds.length, 2);
  assert.ok(folds[0]!.text!.startsWith("Flights: TAP from Boston"), folds[0]!.text!);
  assert.deepEqual([folds[0]!.lines, folds[0]!.cut, folds[0]!.ellipsis], [1, true, "ellipsis"], "the long one: one line, cut by …");
  // The next notes only added a line: named by the line it ended on, where it differs (the reviewer's R-3).
  assert.deepEqual([folds[1]!.text, folds[1]!.cut, folds[1]!.name], ["Hotel: near Alfama.", false, "Hotel: near Alfama."], "the short one whole, and VoiceOver's name is its words");

  // F-25: the guess shows whole at the usual size, in a narrow pane and a wide one.
  await findAndOpen(page, "retirement", ids.guess!);
  assert.deepEqual(await guessShown(page), { text: "Financial advisor (a guess)", fits: true, inCell: true }, "900 by 640");
  await size(app, page, 1600, 900);
  assert.deepEqual(await guessShown(page), { text: "Financial advisor (a guess)", fits: true, inCell: true }, "1600 by 900");
  await size(app, page, 560, 800);
  await page.waitForFunction(() => document.getElementById("detail")!.getBoundingClientRect().width <= 320);
  assert.deepEqual(await guessShown(page), { text: "Financial advisor (a guess)", fits: true, inCell: true }, "the smallest window");

  // F-4: a very wide window: the column at its cap, in the middle of the pane, the top bar's tools over it.
  await size(app, page, 2400, 1300);
  const wide = await page.evaluate(() => {
    const r = (el: Element) => el.getBoundingClientRect();
    const pane = document.getElementById("detail")!;
    const s = getComputedStyle(pane);
    const start = r(pane).left + parseFloat(s.paddingLeft);
    const end = r(pane).left + pane.clientLeft + pane.clientWidth - parseFloat(s.paddingRight);
    const notes = r(document.querySelector("#detail .edit-field-notes")!);
    return {
      width: Math.round(notes.width),
      left: Math.round(notes.left - start),
      right: Math.round(end - notes.right),
      edges: ["detail-start", "detail-fields", "detail-facts", "detail-trail"].map((id) => Math.round(r(document.getElementById(id)!).left - notes.left)),
      tools: [Math.round(r(document.querySelector(".quick-add-input")!).left - notes.left), Math.round(r(document.querySelector(".search-input")!).right - notes.right)],
    };
  });
  assert.equal(wide.width, 640, "about 100 characters a line of notes");
  assert.ok(Math.abs(wide.left - wide.right) <= 1, `in the middle of the pane: ${wide.left} at the left, ${wide.right} at the right`);
  assert.deepEqual(wide.edges, [0, 0, 0, 0], "every part on the column's one left edge");
  assert.deepEqual(wide.tools, [0, 0], "Add a task and Search over the column");

  // F-26: the waiting box in plain words: no "session S-1", no "T-1"; the task the run worked on in quote marks, no box.
  await size(app, page, 900, 640);
  await findAndOpen(page, "passports", ids.waiting!);
  await page.waitForSelector("#detail .facts-waiting .waiting-for");
  const box = await page.evaluate(() => ({
    made: document.querySelector("#detail .facts-waiting .waiting-made")!.textContent!,
    for: document.querySelector("#detail .facts-waiting .waiting-for")!.textContent!,
    approveUnderNotes: document.querySelector("#detail .waiting-approve")!.getBoundingClientRect().top >= document.querySelector("#detail .edit-field-notes")!.getBoundingClientRect().bottom,
  }));
  assert.match(box.made, /^Claude made it in a hand-off nobody watched, today, /);
  assert.equal(box.for, "Claude was working on Sort the inbox");
  for (const words of [box.made, box.for]) assert.doesNotMatch(words, /\b[ST]-\d+\b/, `"${words}" names no number`);
  assert.equal(box.approveUnderNotes, true, "Approve stays under the whole title and notes");
});

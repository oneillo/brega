// A task's details in the real app, its window hidden, on a throwaway
// folder with the test agents (Batch 10, builder D):
// - the row of actions first, at the same height whatever the task's state,
//   then one line or box about where it stands, then the title (F-9);
// - each state in its words: done or dropped and when (F-24), waiting for
//   the person's OK once and calmly with Approve as the main button (F-17), handed
//   back with the agent's reason, even while its session is still open
//   (F-11, F-13), stopped before it was done (F-11), handed off for later
//   (F-23);
// - what an agent did, whole, under the title of a task it finished, its
//   links plain text (F-10);
// - the facts as one quiet line (F-13), the line by Who (F-12), and the
//   guess in Suggested agent said short and whole (F-29);
// - with no task open, the pane's line in the pane's middle, with the scene
//   (F-36, moved there by Batch 16, item 2: the owner's words); each task
//   opening at its top (F-8); a Start that failed in one plain line (F-16);
// - a narrow pane (F-27).
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { today as todayOf, type Actor, type SessionRecord, type Store } from "../src/store/index.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { unwatchedRun } from "./security-window-helpers.ts";
import { findAndOpen, openTask } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";

const TODAY = todayOf(new Date());
const inSession = (session: SessionRecord): Actor => ({ kind: "started session", via: "connector", session });

/** Where the parts are, and what the lines under the row say, in the open task. */
function readTop(page: Page) {
  return page.evaluate(() => {
    const at = (el: Element | null) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) };
    };
    const start = document.getElementById("detail-start")!;
    const under = [...start.children].filter((el) => !el.classList.contains("task-actions"));
    const words = under.flatMap((el) => {
      const leaves = [...el.querySelectorAll("p, blockquote, .start-status, .start-why")];
      return (leaves.length > 0 ? leaves : [el]).map((leaf) => leaf.textContent ?? "");
    });
    return {
      row: at(start.querySelector(".task-actions")),
      under: under.map(at),
      words,
      title: at(document.querySelector("#detail .edit-title")),
      text: (document.getElementById("detail") as HTMLElement).innerText,
    };
  });
}

/** The colour a token gives, as the page draws it. */
const token = (page: Page, name: string) =>
  page.evaluate((name) => {
    const probe = document.createElement("div");
    probe.style.background = `var(${name})`;
    document.getElementById("detail")!.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  }, name);

test("the row of actions is first at one height in every state; where the task stands comes next, in its own words, then the title", async (t) => {
  const ids: Record<string, number> = {};
  const { page } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (s: Store) => {
      const add = (key: string, title: string, more = {}) => (ids[key] = s.addTask(YOU, { title, due: TODAY, ...more }).id);
      add("mine", "Draft the blog post about gardens");
      add("handed", "Plan the training block");
      // Tomorrow by the calendar, not now plus 24 hours: the two differ in the
      // hour around a clock change (Batch 23, suspected 3).
      const nine = new Date();
      nine.setDate(nine.getDate() + 1);
      nine.setHours(9, 0, 0, 0);
      s.handOff(YOU, ids.handed!, "trainer", nine);
      add("running", "Outline the essay");
      s.setSessionPlace(YOU, s.startSession(YOU, ids.running!, "writer").session.id, "pane-1");
      // Handed back while its session is still open, and handed back and ended.
      add("backOpen", "Pick the newsletter subject");
      const open = s.startSession(YOU, ids.backOpen!, "writer").session;
      s.setSessionPlace(YOU, open.id, "pane-2");
      s.handBack(inSession(open), ids.backOpen!, "The tone is your call.");
      add("back", "Choose the opening line");
      const ended = s.startSession(YOU, ids.back!, "writer").session;
      s.setSessionPlace(YOU, ended.id, "pane-3");
      s.handBack(inSession(ended), ids.back!, "Pick one of the three openings.");
      s.endSession(YOU, ended.id);
      // Stopped before it was done, with a note.
      add("stopped", "Write the conference abstract");
      const stopped = s.startSession(YOU, ids.stopped!, "writer").session;
      s.setSessionPlace(YOU, stopped.id, "pane-4");
      s.addTrailLine(inSession(stopped), ids.stopped!, "Outlined three openings.");
      s.endSession(YOU, stopped.id);
      // An agent under Who, with nothing to start it.
      add("who", "Sketch the garden plan", { who: "writer" });
      // Waiting for the person's OK.
      ids.waiting = s.addTask(unwatchedRun(s).run, { title: "Renew the passports", notes: "Both expire in March." }).id;
      // Finished by an agent, its note with a path and an address in it; done and dropped by the person.
      ids.finished = s.addTask(OWN, { title: "Compare standing desks", due: TODAY }).id;
      s.finishTask(OWN, ids.finished, "Saved the comparison in ~/Documents/desks.md.\nThe best one: https://example.com/desk");
      add("done", "Pay the electricity bill");
      s.finishTask(YOU, ids.done!);
      add("dropped", "Return the library books");
      s.dropTask(YOU, ids.dropped!);
    },
  });
  await firstDrawn(page);
  await page.waitForFunction(() => document.body.clientWidth > 0);

  const expected: [string, string, string[]][] = [
    ["mine", "gardens", []],
    ["handed", "training", ["Trainer starts it tomorrow"]],
    ["running", "essay", ["In progress with Writer"]],
    ["backOpen", "newsletter", ["Writer handed it back:", "The tone is your call.", "Its session is still open."]],
    ["back", "opening line", ["Writer handed it back:", "Pick one of the three openings."]],
    ["stopped", "abstract", ["Writer stopped before it was done.", "Its last note:", "Outlined three openings."]],
    ["who", "garden plan", []],
    ["waiting", "passports", ["Waiting for your OK", "No agent can start on it until you approve it below."]],
    ["finished", "standing desks", ["Done today"]],
    ["done", "electricity", ["Done today"]],
    ["dropped", "library", ["Dropped today"]],
  ];
  let rowTop: number | null = null;
  for (const [key, words, says] of expected) {
    await findAndOpen(page, words, ids[key]!);
    const top = (await eventually(async () => {
      const now = await readTop(page);
      return JSON.stringify(now.words) === JSON.stringify(says) ? now : null;
    }, 5_000, `${key}: ${JSON.stringify(says)} (it says ${JSON.stringify((await readTop(page)).words)})`))!;
    rowTop ??= top.row!.top;
    assert.equal(top.row!.top, rowTop, `${key}: the row is where it is for every task`);
    // In order: the row, the lines about its state, the title.
    let above = top.row!.bottom;
    for (const part of top.under) {
      assert.ok(part!.top >= above, `${key}: each line is under the one before`);
      above = part!.bottom;
    }
    assert.ok(top.title!.top >= above, `${key}: the title comes after`);
    // Said once: never "In progress" over a task handed back, never twice that it waits.
    if (key === "backOpen") assert.doesNotMatch(top.text, /In progress/);
    if (key === "waiting") assert.equal(top.text.split("Waiting for your OK").length - 1, 1, "said once");
  }

  // Waiting: calm, not drawn like something that went wrong; the line naming the hand-off looks like no button; Approve is the main button.
  await findAndOpen(page, "passports", ids.waiting!);
  const waiting = await page.evaluate(() => {
    const style = (s: string) => getComputedStyle(document.querySelector(s)!);
    return {
      box: style("#detail .facts-waiting").backgroundColor,
      quoted: style("#detail .facts-waiting .quoted").backgroundColor,
      quotedWeight: style("#detail .facts-waiting .quoted").fontWeight,
      quotedMarks: [getComputedStyle(document.querySelector("#detail .facts-waiting .quoted")!, "::before").content, getComputedStyle(document.querySelector("#detail .facts-waiting .quoted")!, "::after").content],
      approve: style("#detail .waiting-approve").backgroundColor,
    };
  });
  assert.notEqual(waiting.box, await token(page, "--warn-tint"));
  assert.equal(waiting.box, await token(page, "--accent-tint"));
  // Batch 25, F-26 (before, Batch 11's L-8 put it on a chip, which read as a box to type in): set apart by quote marks
  // and its weight, on the box's own colour; still no button's fill.
  assert.equal(waiting.quoted, "rgba(0, 0, 0, 0)", "no fill of its own: not a box, not a button");
  assert.deepEqual([waiting.quotedWeight, waiting.quotedMarks], ["600", ['"\u201C"', '"\u201D"']], "in quote marks, in its own weight");
  assert.notEqual(waiting.quoted, waiting.approve, "not Approve's fill");
  assert.equal(waiting.approve, await token(page, "--accent"), "Approve is the main button");

  // What the agent did, whole, under the title; its path and address plain text.
  await findAndOpen(page, "standing desks", ids.finished!);
  const finished = await page.evaluate(() => {
    const box = (s: string) => document.querySelector(`#detail ${s}`)!.getBoundingClientRect();
    return {
      line: document.querySelector("#detail .finished-by-line")?.textContent ?? null,
      said: document.querySelector("#detail .finished-by-said")?.textContent ?? null,
      links: document.querySelectorAll("#detail .finished-by .note-link, #detail .finished-by button, #detail .finished-by a").length,
      order: box(".edit-title").bottom <= box(".finished-by").top && box(".finished-by").bottom <= box(".edit-grid").top,
    };
  });
  assert.match(finished.line ?? "", /^Your session finished it today, \d{1,2}:\d{2}\s?[AP]M$/);
  assert.equal(finished.said, "Saved the comparison in ~/Documents/desks.md.\nThe best one: https://example.com/desk");
  assert.equal(finished.links, 0, "an agent's words: nothing in them opens anything");
  assert.equal(finished.order, true, "between the title and the settings");

  // The facts: one quiet line.
  await findAndOpen(page, "gardens", ids.mine!);
  const facts = await page.evaluate(() => ({
    parts: [...document.querySelectorAll<HTMLElement>("#detail-facts dd")].map((dd) => [dd.dataset.fact, dd.textContent]),
    height: document.querySelector("#detail-facts .facts")!.getBoundingClientRect().height,
  }));
  assert.deepEqual(facts.parts.slice(0, 2), [["id", `T-${ids.mine}`], ["status", "Open"]]);
  assert.equal(facts.parts[2]![0], "made");
  assert.match(facts.parts[2]![1]!, /^made today, \d{1,2}:\d{2}\s?[AP]M$/);
  assert.equal(facts.parts.length, 3, "who has it is Who, above");
  assert.equal(facts.height, 16, "one line");

  // Suggested agent's guess: short, and whole in its box.
  const guess = await page.evaluate(() => {
    const box = document.querySelector<HTMLSelectElement>("#detail .edit-field-suggested select")!;
    const s = getComputedStyle(box);
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.font = s.font;
    const text = box.selectedOptions[0]!.textContent!;
    return { text, fits: ctx.measureText(text).width <= box.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) };
  });
  assert.deepEqual(guess, { text: "Writer (a guess)", fits: true });

  // An agent under Who that nothing will start: the line is right under Who.
  await findAndOpen(page, "garden plan", ids.who!);
  const who = await page.evaluate(() => {
    const at = (s: string) => document.querySelector(`#detail ${s}`)!.getBoundingClientRect();
    const note = document.querySelector<HTMLElement>("#detail .edit-who-note")!;
    return { text: note.textContent, shown: !note.hidden, note: at(".edit-who-note"), box: at(".edit-field-who select"), notes: at(".edit-field-notes") };
  });
  assert.equal(who.text, "Writer won't start on this by itself. Press Start, or ask an agent to hand it off.");
  assert.equal(who.shown, true);
  assert.ok(who.note.top >= who.box.bottom && who.note.top - who.box.bottom <= 12, `the line is ${who.note.top - who.box.bottom} pixels under Who`);
  assert.equal(Math.round(who.note.left), Math.round(who.box.left), "lined up with Who");
  assert.ok(who.note.bottom <= who.notes.top, "above the notes");
  // Not on a task with nobody under Who.
  await findAndOpen(page, "gardens", ids.mine!);
  assert.equal(await page.locator("#detail .edit-who-note").isVisible(), false);
});

async function size(app: ElectronApplication, page: Page, width: number, height = 640) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction((w) => document.body.clientWidth === w, width);
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

test("with no task open, the pane's line is in the middle of the pane, across; a task opens at its top; a Start that failed says so in one plain line under the row", async (t) => {
  const stand = standIns(t);
  stand.rexMode({ fail: ["new", "window new"] });
  let long = 0;
  let plain = 0;
  const { app, page } = await launchApp(t, {
    env: stand.env(),
    prepare: (s: Store) => {
      long = s.addTask(YOU, { title: "Read the long notes", due: TODAY, notes: Array.from({ length: 80 }, (_, i) => `Line ${i + 1} of the notes.`).join("\n") }).id;
      plain = s.addTask(YOU, { title: "Call the plumber", due: TODAY }).id;
    },
  });
  await firstDrawn(page);

  // A wide window, nothing open: the line in the middle of the pane, across, with the scene under it (F-36; Batch 16, item 2).
  await size(app, page, 1600, 900);
  await page.waitForSelector("#detail-none .detail-none-words", { state: "visible" });
  const none = await page.evaluate(() => {
    const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(document.querySelector("#detail-none .detail-none-words")!);
    const words = range.getBoundingClientRect();
    return { pane: box("#detail-none"), words: { across: (words.left + words.right) / 2 } };
  });
  const paneMiddle = (none.pane.left + none.pane.right) / 2;
  assert.ok(Math.abs(none.words.across - paneMiddle) <= 1, `the line's middle is at ${none.words.across}, the pane's at ${paneMiddle}`);

  // Each task opens at its top (F-8).
  await size(app, page, 900);
  await openTask(page, long);
  await page.evaluate(() => {
    const pane = document.getElementById("detail")!;
    pane.scrollTop = pane.scrollHeight;
  });
  assert.ok((await page.evaluate(() => document.getElementById("detail")!.scrollTop)) > 0, "scrolled down");
  await openTask(page, plain);
  assert.equal(await page.evaluate(() => document.getElementById("detail")!.scrollTop), 0);
  await openTask(page, long);
  assert.equal(await page.evaluate(() => document.getElementById("detail")!.scrollTop), 0, "and back again");
  await openTask(page, plain);

  // A Start Rex can't open: one plain line under the row, in the warm box; the row stays where it was (F-16).
  const before = (await readTop(page)).row!.top;
  await page.click("#detail-start .start-button");
  const failed = (await eventually(async () => {
    const now = await readTop(page);
    return now.words.length > 0 ? now : null;
  }, 10_000, "the line that says it didn't start"))!;
  assert.deepEqual(failed.words, ["Claude didn't start: Rex couldn't open a tab for it. Try again."]);
  assert.equal(failed.row!.top, before);
  assert.ok(failed.under[0]!.top >= failed.row!.bottom);
  const box = await page.evaluate(() => getComputedStyle(document.querySelector("#detail-start .start-failed")!).backgroundColor);
  assert.equal(box, await token(page, "--warn-tint"));
});

test("in a narrow pane Mark done and Drop go to the next line together, a week's days keep even lines, Tomorrow and Next week stay beside the day where they fit, and a divider that can't move doesn't look as if it can", async (t) => {
  let id = 0;
  const { app, page } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (s: Store) => void (id = s.addTask(YOU, { title: "Water the plants", due: TODAY, repeat: { every: "week", interval: 1, weekdays: ["mon", "wed", "fri"] } }).id),
  });
  await firstDrawn(page);
  const read = () =>
    page.evaluate(() => {
      const box = (el: Element) => {
        const r = el.getBoundingClientRect();
        return { top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right) };
      };
      const one = (s: string) => box(document.querySelector(`#detail ${s}`)!);
      const tops = [...document.querySelectorAll("#detail .edit-repeat-day")].map((b) => box(b).top);
      const lines = [...new Set(tops)].map((top) => tops.filter((t) => t === top).length);
      const divider = document.getElementById("divider")!;
      return {
        row: one(".task-actions"),
        start: one(".start-split"),
        done: one(".task-actions .edit-finish"),
        drop: one(".task-actions .edit-drop"),
        lines,
        day: one(".edit-field-defer .edit-day-box"),
        later: [...document.querySelectorAll("#detail .edit-defer-to")].map(box),
        fixed: divider.hasAttribute("data-fixed"),
        cursor: getComputedStyle(divider).cursor,
      };
    });

  // The narrowest window.
  await size(app, page, 560);
  await openTask(page, id);
  let at = await read();
  assert.ok(at.done.top > at.start.top, "Mark done is on the second line");
  assert.equal(at.drop.top, at.done.top, "with Drop");
  assert.equal(at.done.left, at.row.left, "Mark done starts the line");
  assert.equal(at.drop.right, at.row.right, "Drop at its far end");
  assert.ok([[7], [4, 3]].some((even) => JSON.stringify(even) === JSON.stringify(at.lines)), `the days are on lines of ${JSON.stringify(at.lines)}`);
  assert.equal(at.later[0]!.top, at.later[1]!.top, "Tomorrow and Next week go under the day together");
  assert.deepEqual([at.fixed, at.cursor], [true, "default"], "the divider can't move here");

  // A pane with room beside the day, one setting across.
  await size(app, page, 813);
  await page.waitForFunction(() => Math.round(document.getElementById("detail")!.getBoundingClientRect().width) === 352);
  at = await read();
  assert.deepEqual(at.later.map((b) => b.top), [at.day.top, at.day.top], "beside the day");
  assert.ok([[7], [4, 3]].some((even) => JSON.stringify(even) === JSON.stringify(at.lines)), `the days are on lines of ${JSON.stringify(at.lines)}`);

  // The window's first size: everything on one line, and the divider moves.
  await size(app, page, 900);
  at = await read();
  assert.equal(at.drop.top, at.start.top);
  assert.deepEqual(at.later.map((b) => b.top), [at.day.top, at.day.top]);
  assert.ok([[7], [4, 3]].some((even) => JSON.stringify(even) === JSON.stringify(at.lines)), `the days are on lines of ${JSON.stringify(at.lines)}`);
  assert.deepEqual([at.fixed, at.cursor], [false, "col-resize"]);
});

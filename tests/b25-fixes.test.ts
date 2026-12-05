// Batch 25, the reviewer's findings, fixed:
// - R-1: a double click on Looks good or Reopen in the open task never lands
//   on what takes its place (Bring back, Mark done, Start's list): the
//   window's half-second pause, as for Approve.
// - R-9: Looks good or Reopen by keys leaves the keys on a button, not on
//   the whole row of actions.
// - R-3: an old copy of the notes is named by where it differs from the
//   notes that replaced it, so copies that grew line by line read apart.
// - R-6: Start from the menu with the keys on the task's own row leaves
//   them on Show in Rex.
// - R-8: a file named on a line of its own that is gone shows muted, with
//   "not found", and opens nothing.
// - R-10: the Task menu doesn't call a list empty when its tasks are in
//   closed groups.
// - R-11: a drop beside a task handed back first in its group lands where
//   it was dropped; the handed-back task itself stays first, and says why.
// - R-12: how to answer a hand-back shows only where Start can run.
// Hidden windows on throwaway data folders, stand-ins for rex and claude.
import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ElectronApplication, Page } from "playwright-core";
import { ANSWER_HOW } from "../src/renderer/edit/fields.ts";
import { SETTLE_MS } from "../src/renderer/lists/index.ts";
import { foldWords } from "../src/renderer/trail/words.ts";
import { addDays, type Store } from "../src/store/index.ts";
import type { Detail } from "../src/window/contract.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { asSession, window as YOU } from "./helpers/store-setup.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu, CLI, noticeSays, openTask, rowOf, rowShown, storeHas, taskIn, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function size(app: ElectronApplication, page: Page, width: number, height = 640): Promise<void> {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction((w) => document.body.clientWidth === w, width);
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

/** The middle of what `selector` finds. */
async function middleOf(page: Page, selector: string) {
  const box = (await page.locator(selector).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The focus key of the button under a spot, or null. */
const buttonAt = (page: Page, spot: { x: number; y: number }) =>
  page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest<HTMLElement>("button")?.dataset.focusKey ?? null, spot);

/** What has the keys: its focus key, else its class. */
const keysOn = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return el === null ? "" : `${el.tagName}.${el.className}${el.dataset.focusKey ? `:${el.dataset.focusKey}` : ""}`;
  });

test("R-1 and R-9: a double click on Looks good or Reopen in the open task does that and nothing else; by keys, the keys land on a button", async (t) => {
  const ids: Record<string, number> = {};
  const { app, page, store } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (s: Store) => {
      for (const key of ["desks", "intro", "rent", "gate"]) {
        ids[key] = s.addTask(CLI, { title: `Finished: ${key}`, due: TODAY }).id;
        const { session } = s.startSession(YOU, ids[key]!, "writer");
        s.finishTask(asSession(session), ids[key]!, "Done it.");
        s.endSession(YOU, session.id);
      }
    },
  });
  await firstDrawn(page);
  await size(app, page, 900, 640);
  await page.click(".tab[data-tab='review']");

  // Looks good, then a second click as soon as Bring back has come under the pointer: ignored.
  await openTask(page, ids.desks!);
  await page.waitForSelector("#detail .task-actions .review-looks-good");
  const good = await middleOf(page, "#detail .task-actions .review-looks-good");
  await page.mouse.move(good.x, good.y);
  await page.mouse.click(good.x, good.y);
  await eventually(async () => (await buttonAt(page, good)) === "restore", 5_000, "Bring back under the pointer");
  await page.mouse.click(good.x, good.y);
  await pause(SETTLE_MS + 200);
  const desks = taskIn(store, ids.desks!);
  assert.deepEqual([desks.status, desks.toReview], ["done", false], "done and out of Review, not brought back");

  // Reopen at its right end, then a second click once Mark done is there: open, not marked done again.
  await openTask(page, ids.intro!);
  await page.waitForSelector("#detail .task-actions .review-reopen");
  const box = (await page.locator("#detail .task-actions .review-reopen").boundingBox())!;
  const again = { x: box.x + box.width - 4, y: box.y + box.height / 2 };
  await page.mouse.move(again.x, again.y);
  await page.mouse.click(again.x, again.y);
  await eventually(async () => (await buttonAt(page, again)) === "finish", 5_000, "Mark done under the pointer");
  await page.mouse.click(again.x, again.y);
  await pause(SETTLE_MS + 200);
  assert.equal(taskIn(store, ids.intro!).status, "open", "open, not done again");

  // R-9: by keys, Space on Looks good, then on Reopen: the keys stay on a button each time.
  await openTask(page, ids.rent!);
  await page.locator("#detail .task-actions .review-looks-good").focus();
  await page.keyboard.press("Space");
  await eventually(() => !taskIn(store, ids.rent!).toReview, 5_000, "looked at by keys");
  await eventually(async () => (await page.locator("#detail .task-actions .review-looks-good").count()) === 0, 5_000, "Looks good gone");
  assert.match(await keysOn(page), /^BUTTON\./, "after Looks good, the keys on a button");
  await openTask(page, ids.gate!);
  await page.locator("#detail .task-actions .review-reopen").focus();
  await page.keyboard.press("Space");
  await storeHas(store, ids.gate!, (x) => x.status === "open", "reopened by keys");
  await eventually(async () => (await page.locator("#detail .task-actions .review-reopen").count()) === 0, 5_000, "Reopen gone");
  assert.match(await keysOn(page), /^(BUTTON|SELECT)\./, "after Reopen, the keys on a control");
});

test("R-3: old copies of notes that grew line by line are named apart; the made-up trip's four read differently", () => {
  const lines = [
    "Flights: TAP from Boston on the 12th, back on the 20th.",
    "Hotel: the one near Alfama, three nights, then Porto.",
    "Train to Porto on the 15th, the morning one.",
    "Ask Dana for the restaurant list she made last year.",
    "Book the Sintra day trip before the weekend.",
  ];
  const copies = [1, 2, 3, 4].map((n) => lines.slice(0, n).join("\n"));
  // As the trail names them: each copy against the notes that replaced it, the last against the notes now.
  const names = copies.map((copy, i) => foldWords(copy, copies[i + 1] ?? lines.join("\n")));
  assert.deepEqual(names, lines.slice(0, 4), "each copy by the line it ended on, which the next one built on");
  assert.equal(new Set(names).size, 4, "all four differ");

  // A line changed in the middle: the copy is named by its own line there.
  assert.equal(foldWords("Passport.\nCharger.\nPlug adapter.", "Passport.\nCharger and cable.\nPlug adapter."), "Charger.");
  // The first line changed, or the notes cleared: the first line, as before.
  assert.equal(foldWords("Version 1 of the list.\nPack.", "Version 2 of the list.\nPack."), "Version 1 of the list.");
  assert.equal(foldWords("Version 2 of the list.\nPack.", "Version 3 of the list.\nPack."), "Version 2 of the list.");
  assert.equal(foldWords("Passport.", ""), "Passport.");
  assert.equal(foldWords("  \n ", "Passport."), "The notes before");
});

test("R-6, R-12: Start from the menu with the keys on the task's row leaves them on Show in Rex; how to answer a hand-back shows only where Start can run", async (t) => {
  const stand = standIns(t);
  stand.claudeMode("wait");
  let back = 0;
  const { app, page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (s) => {
      s.addTask(CLI, { title: "Plan the training block", due: TODAY });
      back = s.addTask(CLI, { title: "Choose the opening line", due: TODAY, notes: "Three in the draft." }).id;
      const { session } = s.startSession(YOU, back, "writer");
      s.handBack(asSession(session), back, "Which one sounds like you?");
      s.endSession(YOU, session.id);
    },
  });
  await rowShown(page, 1);
  // R-12, with Claude Code and Rex here: the line shows.
  await openTask(page, back);
  await eventually(async () => (await page.locator("#detail .edit-answer-how").isVisible()) === true, 5_000, "how to answer, where Start can run");
  assert.equal(await page.locator("#detail .edit-answer-how").textContent(), ANSWER_HOW);

  // R-6: opened by a click, the keys on its row, then Task > Start.
  await openTask(page, 1);
  await rowOf(page, 1).focus();
  assert.match(await keysOn(page), /^LI\./, "the keys on the task's row");
  await chooseMenu(app, "start");
  await eventually(() => store.sessions(CLI, { taskId: 1 }).length === 1, 10_000, "a session on T-1");
  await eventually(async () => /start-show/.test(await keysOn(page)), 5_000, "the keys on Show in Rex");
});

test("R-12: without Claude Code, a handed-back task doesn't say to Start again", async (t) => {
  let back = 0;
  const { page } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS, TASKS_CLAUDE: "/nonexistent/brega-test/claude", TASKS_REX: "/nonexistent/brega-test/rex" },
    prepare: (s) => {
      back = s.addTask(CLI, { title: "Choose the opening line", due: TODAY }).id;
      const { session } = s.startSession(YOU, back, "writer");
      s.handBack(asSession(session), back, "Which one sounds like you?");
      s.endSession(YOU, session.id);
    },
  });
  await openTask(page, back);
  const detail = (await page.evaluate((id) => window.tasks.detail(id), back)) as Detail;
  assert.ok(detail.startNeeds, "Start can't run on this Mac");
  await page.waitForSelector("#detail-start .start-off-why");
  assert.equal(await page.locator("#detail .edit-answer-how").isVisible(), false, "no line saying to Start again");
});

/** Drag a task's row and drop it before or after another (as window-edit-drag.test.ts does). False when the window wouldn't take it there. */
function drag(page: Page, id: number, row: number, where: "before" | "after"): Promise<boolean> {
  return page.evaluate(
    ({ id, row, where }) => {
      const source = document.querySelector(`.row[data-task-id="${id}"]`)!;
      const to = document.querySelector(`.row[data-task-id="${row}"]`)!;
      const data = new DataTransfer();
      source.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: data }));
      const box = to.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, dataTransfer: data, clientX: box.left + 10, clientY: where === "after" ? box.bottom - 1 : box.top + 1 };
      const over = new DragEvent("dragover", at);
      to.dispatchEvent(over);
      if (over.defaultPrevented) to.dispatchEvent(new DragEvent("drop", at));
      source.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: data }));
      return over.defaultPrevented;
    },
    { id, row, where },
  );
}

const shownOrder = (page: Page, group: string) =>
  page.evaluate((key) => [...document.querySelectorAll<HTMLElement>(`.group[data-group="${key}"] .row`)].map((r) => Number(r.dataset.taskId)), group);

/** Which of the Task menu's moving items are on. */
const moving = (app: ElectronApplication) =>
  app.evaluate(({ Menu }) => ["open-task", "next-task", "previous-task"].filter((id) => Menu.getApplicationMenu()!.getMenuItemById(id)!.enabled));

test("R-11 and R-10: a drop beside a handed-back task lands where it was dropped, the handed-back one stays first and says why; closed groups aren't an empty list", async (t) => {
  let back = 0;
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => {
      // The handed-back task first, so the store keeps it last in Today; each added after goes on top of it.
      back = s.addTask(CLI, { title: "Rebalance the IRA", due: TODAY }).id;
      const { session } = s.startSession(YOU, back, "writer");
      s.handBack(asSession(session), back, "Sell, or move new money only?");
      s.endSession(YOU, session.id);
      for (const title of ["Water the plants", "Call the bank", "Pay the rent"]) s.addTask(CLI, { title, due: TODAY });
    },
  });
  await rowShown(page, back);
  const start = await shownOrder(page, "today");
  assert.equal(start[0], back, "handed back first");
  const [, a, b, c] = start as [number, number, number, number];
  // The last one dropped right under the handed-back task: it is drawn there, at the top of the rest.
  assert.equal(await drag(page, c, back, "after"), true);
  await eventually(async () => JSON.stringify(await shownOrder(page, "today")) === JSON.stringify([back, c, a, b]), 5_000, "dropped under it");
  // The last one now dropped above the handed-back task: the nearest it can go, right under it.
  assert.equal(await drag(page, b, back, "before"), true);
  await eventually(async () => JSON.stringify(await shownOrder(page, "today")) === JSON.stringify([back, b, c, a]), 5_000, "dropped above it: as near as it can go");
  // The handed-back task dragged lower: it stays first, and the notice says why.
  await drag(page, back, a, "after");
  await noticeSays(page, '"Rebalance the IRA" waits on your answer, so it stays first in its group.');
  assert.deepEqual(await shownOrder(page, "today"), [back, b, c, a]);

  // R-10: every task in a closed group (Tomorrow, Upcoming): the list isn't empty to the menu.
  for (const id of [1, 2, 3, 4]) store.updateTask(CLI, id, { due: addDays(TODAY, id === back ? 9 : 1) });
  await page.locator("#view section.group[data-group='today'] .row").first().waitFor({ state: "detached", timeout: 5_000 });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.locator("#view").focus();
  await eventually(async () => (await moving(app)).includes("next-task"), 5_000, "Next Task on, with tasks in closed groups");
});

test("R-8: a gone file on a line of its own is muted with \"not found\", light and dark, and opens nothing", async (t) => {
  const stand = standIns(t);
  const home = scratchFolder(t);
  const here = join(home, "plan.md");
  writeFileSync(here, "# Plan\n");
  const gone = join(home, "old-budget.xlsx");
  let id = 0;
  const { page } = await launchApp(t, {
    env: { ...stand.env(), TASKS_LINKS_HOME: home },
    prepare: (s) => void (id = s.addTask(CLI, { title: "Sort the budget", due: TODAY, notes: `The plan:\n${here}\nLast year's:\n~/old-budget.xlsx\nAnd inline ~/gone.md stays words.` }).id),
  });
  const detail = (await page.evaluate((i) => window.tasks.detail(i), id)) as Detail;
  assert.deepEqual(
    detail.links.map((l) => [l.target, l.gone ?? false]),
    [
      [here, false],
      [gone, true],
    ],
    "the gone file kept with its flag; the inline one stays text",
  );
  await openTask(page, id);
  await page.waitForSelector("#detail .note-gone");
  const read = () =>
    page.evaluate(() => {
      const el = document.querySelector<HTMLElement>("#detail .note-gone")!;
      const why = el.nextElementSibling as HTMLElement;
      const live = document.querySelector<HTMLElement>("#detail .note-link")!;
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const w = why.getBoundingClientRect();
      return {
        text: el.textContent,
        why: why.textContent,
        whyBeside: Math.abs(w.top + w.height / 2 - (r.top + r.height / 2)) <= 4 && w.left >= r.right,
        colour: s.color,
        liveColour: getComputedStyle(live).color,
        underline: s.textDecorationLine,
        role: el.getAttribute("role"),
        tab: el.tabIndex,
        buttons: [...document.querySelectorAll(".open-button")].map((b) => b.textContent),
        cursor: s.cursor,
      };
    });
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const g = await read();
    assert.equal(g.text, "~/old-budget.xlsx", scheme);
    assert.equal(g.why, "not found", `${scheme}: says it isn't there`);
    assert.ok(g.whyBeside, `${scheme}: beside the path, on its line`);
    assert.notEqual(g.colour, g.liveColour, `${scheme}: muted, not a link's colour`);
    assert.equal(g.underline, "underline", `${scheme}: still looks like a link`);
    assert.deepEqual([g.role, g.tab], [null, -1], `${scheme}: not a link to press, nor a stop for the keys`);
    assert.notEqual(g.cursor, "pointer", `${scheme}: no pointing hand`);
    assert.deepEqual(g.buttons, ["Open plan.md"], `${scheme}: no button for the gone file`);
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.click("#detail .note-gone");
  await pause(300);
  assert.deepEqual(stand.openCalls(), [], "a click on it opens nothing");
});

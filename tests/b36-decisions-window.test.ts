// Batch 36, item 2: the Decisions tab in the real window (hidden, on a
// throwaway data folder with the test agents; it never takes the Mac's
// focus). Decisions are put in as agent sessions put them (askDecision);
// only clicks in the window answer.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { changeDecision } from "../src/store/decisions.ts";
import { decisionWithTrail } from "../src/store/decide.ts";
import type { Store } from "../src/store/index.ts";
import { CHANGED_LINE, UNWATCHED_LINE } from "../src/renderer/decisions/words.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { ask, asking, handOff, ownKey, wordsOf } from "./helpers/decisions.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu, noticeSays } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

const DAY_MS = 86_400_000;

interface Ids {
  scanner: number;
  desk: number;
  training: number;
  blog: number;
  deskKey: string;
}

/** Four open decisions in three names: one not confirmed for nine days, one from Trainer's hand-off nobody watched. */
function fill(store: Store): Ids {
  const now = Date.now();
  const scanner = ask(store, asking("Home office", "Cancel the old scanner's cloud plan?", { reason: "deletes_data" }), new Date(now - 9 * DAY_MS)).id;
  const deskKey = ownKey();
  const desk = ask(store, asking("Home office", "Buy the second standing desk now, at $420?"), new Date(now - 3 * 3_600_000), OWN, deskKey).id;
  const run = handOff(store);
  const training = ask(store, asking("Training block", "Move Thursday's heavy day to Saturday?", { reason: "needs_time", files: ["https://example.com/plan"] }), new Date(now - 4 * DAY_MS), run.actor, run.key, true).id;
  const blog = ask(store, asking("Blog: the habits series", "Publish part 2 this Friday?", { reason: "publishes_or_shares" }), new Date(now - DAY_MS)).id;
  return { scanner, desk, training, blog, deskKey };
}

async function start(t: test.TestContext): Promise<{ app: ElectronApplication; page: Page; store: Store; ids: Ids }> {
  let ids: Ids | undefined;
  const { app, page, store } = await launchApp(t, { env: { TASKS_AGENTS_DIR: TEST_AGENTS }, prepare: (s) => void (ids = fill(s)) });
  await firstDrawn(page);
  return { app, page, store, ids: ids! };
}

const showing = (page: Page) => page.evaluate(() => document.getElementById("view")!.dataset.tab ?? null);
const row = (page: Page, id: number) => page.locator(`#view .row[data-decision-id="${id}"]`);
const pane = (page: Page) => page.locator("#detail-decision");

async function openDecisions(page: Page) {
  await page.click("#tabs [data-tab='decisions']");
  await page.waitForFunction(() => document.getElementById("view")!.dataset.tab === "decisions");
}

async function openOne(page: Page, id: number) {
  await row(page, id).locator(".row-title").click();
  await page.waitForSelector(`#detail-decision .decision-open[data-decision-id="${id}"]`);
}

test("the tab stands between Review and Done with its count; Command-3 shows it, Command-4 Done, and the View menu has both", async (t) => {
  const { app, page } = await start(t);
  const tabs = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#tabs [role='tab']")].map((tab) => [tab.dataset.tab, tab.textContent, tab.getAttribute("aria-label")]));
  assert.deepEqual(tabs, [
    ["tasks", "Tasks", null],
    ["review", "Review", null],
    ["decisions", "Decisions4", "Decisions, 4 to answer"],
    ["done", "Done", null],
  ]);
  await page.keyboard.press("Meta+3");
  await eventually(async () => (await showing(page)) === "decisions", 5_000, "Command-3 shows Decisions");
  await page.keyboard.press("Meta+4");
  await eventually(async () => (await showing(page)) === "done", 5_000, "Command-4 shows Done");
  const menu = await app.evaluate(({ Menu }) =>
    ["show-review", "show-decisions", "show-done"].map((id) => {
      const item = Menu.getApplicationMenu()!.getMenuItemById(id)!;
      return [item.label, item.accelerator, item.type, item.checked];
    }),
  );
  assert.deepEqual(menu, [
    ["Review", "CmdOrCtrl+2", "radio", false],
    ["Decisions", "CmdOrCtrl+3", "radio", false],
    ["Done", "CmdOrCtrl+4", "radio", true],
  ]);
  await chooseMenu(app, "show-decisions");
  await eventually(async () => (await showing(page)) === "decisions", 5_000, "View > Decisions shows it");
  // Nothing on the tab is a task: the Tasks tab's counts don't see them.
  assert.equal(await page.locator("#view .row[data-task-id]").count(), 0);
});

test("rows by name, oldest group first: the question, who asked, how long ago, why it's his call, not confirmed after a week, a run nobody watched", async (t) => {
  const { page, ids } = await start(t);
  await openDecisions(page);
  const groups = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#view section.group")].map((g) => ({
      title: g.querySelector(".group-title")?.textContent,
      count: g.querySelector(".group-count")?.textContent,
      rows: [...g.querySelectorAll<HTMLElement>(".row")].map((r) => [Number(r.dataset.decisionId), r.querySelector(".row-who")?.textContent, r.querySelector(".row-day")?.textContent, r.querySelector(".row-decision-line")?.textContent]),
    })),
  );
  assert.deepEqual(groups, [
    {
      title: "Home office",
      count: "2",
      rows: [
        [ids.scanner, "Your session", "9 days", "Deletes your data · not confirmed for 9 days"],
        [ids.desk, "Your session", "3 hours", "Spends money"],
      ],
    },
    { title: "Training block", count: "1", rows: [[ids.training, "Trainer", "4 days", "Needs your time · asked by a run nobody watched"]] },
    { title: "Blog: the habits series", count: "1", rows: [[ids.blog, "Your session", "1 day", "Publishes or shares"]] },
  ]);
  // A run nobody watched: it says so, opened, and its file is words with no button.
  await openOne(page, ids.training);
  assert.equal(await pane(page).locator(".decision-unwatched").textContent(), UNWATCHED_LINE);
  assert.equal(await pane(page).locator("button.open-button").count(), 0);
  assert.equal(await pane(page).locator(".decision-file-words").textContent(), "https://example.com/plan");
});

test("opened, top to bottom; OK answers it with Undo on the notice; Change my answer until read; answered rows under Closed this week", async (t) => {
  const { page, store, ids } = await start(t);
  await openDecisions(page);
  await openOne(page, ids.desk);
  // Where it stands, the question with its facts, its file, then its parts, each under its heading.
  const parts = await pane(page).evaluate((root) => [...root.querySelectorAll<HTMLElement>(".decision-open > *")].map((el) => el.classList[el.classList.length - 1]));
  assert.deepEqual(parts.slice(0, 2), ["decision-state", "decision-head"]);
  const headings = await pane(page).locator(".decision-heading").allTextContents();
  assert.deepEqual(headings, ["Why it's your call", "What waits", "Recommended: option 1", "The options", "Your words", "Trail"]);
  // Numbered 1, 2, 3, as the trail ("Chose 1.") and agents name them (B40-7).
  assert.deepEqual((await pane(page).locator(".decision-option-name").allTextContents()).map((name) => name.slice(0, 3)), ["1. ", "2. "]);
  assert.deepEqual(await pane(page).locator(".decision-answer").allTextContents(), ["OK, go with this", "Choose this"]);
  assert.deepEqual(await pane(page).locator(".decision-thoughts").allTextContents(), ["Send thoughts only"]);

  await pane(page).locator(".decision-words").fill("Go, and order the cable trays too.");
  await pane(page).locator(".decision-answer.primary").click();
  await noticeSays(page, /^Answered "Buy the second standing desk now/);
  assert.equal(await page.locator("#notice .notice-undo").count(), 1, "Undo on the notice");
  const answered = decisionWithTrail(store, YOU, ids.desk)!.decision;
  assert.deepEqual([answered.state, answered.answer?.option, answered.answer?.words], ["answered", 0, "Go, and order the cable trays too."]);
  // It left its group for Closed this week, which opens, still open in the pane.
  await page.waitForSelector(`#view section.group[data-group="decided"] .row[data-decision-id="${ids.desk}"][aria-selected="true"]`);
  assert.equal(await page.locator("#tabs [data-tab='decisions'] .tab-count").textContent(), "3");
  assert.match((await row(page, ids.desk).locator(".row-decision-line").textContent()) ?? "", /^You said OK: Buy it now · not read yet$/);
  assert.equal(await pane(page).locator(".decision-answer-chosen").textContent(), "OK: 1. Buy it now");
  assert.equal(await pane(page).locator(".decision-change").count(), 1, "Change my answer");

  // Undo: it waits for the person again.
  await page.locator("#notice .notice-undo").click();
  await eventually(() => decisionWithTrail(store, YOU, ids.desk)!.decision.state === "open", 5_000, "Undo");
  await page.waitForSelector(`#view section.group:not([data-group="decided"]) .row[data-decision-id="${ids.desk}"]`);

  // Choose another, then change it.
  await pane(page).locator(".decision-answer:not(.primary)").click();
  await eventually(() => decisionWithTrail(store, YOU, ids.desk)!.decision.answer?.option === 1, 5_000, "Choose this");
  assert.equal(decisionWithTrail(store, YOU, ids.desk)!.decision.answer?.words, "", "the box was emptied by the answer Undo took back");
  await pane(page).locator(".decision-change").click();
  // Thoughts only, with no thoughts: refused, in plain words.
  await page.waitForTimeout(600);
  await pane(page).locator(".decision-thoughts").click();
  await noticeSays(page, /^Write your thoughts, or choose an option\./);
  await pane(page).locator(".decision-words").fill("Not yet; ask me in January.");
  await pane(page).locator(".decision-thoughts").click();
  await eventually(() => decisionWithTrail(store, YOU, ids.desk)!.decision.answer?.option === null, 5_000, "changed to thoughts only");
  assert.equal(decisionWithTrail(store, YOU, ids.desk)!.decision.answer?.words, "Not yet; ask me in January.");

  // Keep my answer: what the person typed while changing it is let go, and the answer stands.
  await pane(page).locator(".decision-change").click();
  await pane(page).locator(".decision-words").fill("On second thought, buy it.");
  await pane(page).locator(".decision-keep").click();
  assert.equal(await pane(page).locator(".decision-words").count(), 0, "the box goes with the answer buttons");
  await pane(page).locator(".decision-change").click();
  assert.equal(await pane(page).locator(".decision-words").inputValue(), "Not yet; ask me in January.", "the box holds his answer's words, not what he let go");
  assert.equal(decisionWithTrail(store, YOU, ids.desk)!.decision.answer?.option, null, "his answer stands");
});

test("replaced while he reads it: his next click is refused once and shows the new words; the click after answers them", async (t) => {
  const { page, store, ids } = await start(t);
  await openDecisions(page);
  await openOne(page, ids.desk);
  changeDecision(store, OWN, ids.deskKey, false, ids.desk, { op: "replace", decision: wordsOf(asking("Home office", "Buy the second desk now, at $380?")) });
  // The window shows the new words as soon as it hears of the change, and says they changed.
  await page.waitForFunction(() => document.querySelector("#detail-decision .decision-question")?.textContent === "Buy the second desk now, at $380?");
  assert.equal(await pane(page).locator(".decision-changed").textContent(), CHANGED_LINE);
  await pane(page).locator(".decision-answer.primary").click();
  await noticeSays(page, /changed this decision after you opened it, so nothing was answered/);
  assert.equal(decisionWithTrail(store, YOU, ids.desk)!.decision.state, "open", "refused once");
  await page.waitForTimeout(600);
  await pane(page).locator(".decision-answer.primary").click();
  await eventually(() => decisionWithTrail(store, YOU, ids.desk)!.decision.state === "answered", 5_000, "the second click answers");
});

test("keys: the arrows go from row to row, Return opens and goes in, Escape closes with the keys on its row; no key answers", async (t) => {
  const { page, store, ids } = await start(t);
  await openDecisions(page);
  await page.focus("#tabs [data-tab='decisions']");
  await page.keyboard.press("ArrowDown");
  const keysOn = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.focusKey ?? null);
  assert.equal(await keysOn(), `decision:${ids.scanner}`);
  await page.keyboard.press("ArrowDown");
  assert.equal(await keysOn(), `decision:${ids.desk}`);
  await page.keyboard.press("Enter");
  await page.waitForSelector(`#detail-decision .decision-open[data-decision-id="${ids.desk}"]`);
  await page.keyboard.press("ArrowDown");
  await page.waitForSelector(`#detail-decision .decision-open[data-decision-id="${ids.training}"]`);
  assert.equal(await keysOn(), `decision:${ids.training}`, "with one open, it follows the keys");
  await page.keyboard.press("Escape");
  await pane(page).locator(".decision-open").waitFor({ state: "detached" });
  assert.equal(await keysOn(), `decision:${ids.training}`);
  // Left goes to the group's name, Return there closes it.
  await page.keyboard.press("ArrowLeft");
  assert.equal(await keysOn(), "group:decision:training block");
  // Every key in the window's table, and Return and Space, on an open decision: nothing answers.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.waitForSelector(`#detail-decision .decision-open[data-decision-id="${ids.training}"]`);
  for (const key of ["Meta+Enter", "Meta+Backspace", "Shift+Meta+L", "Shift+Meta+O", "Meta+r", "t", "w", " "]) await page.keyboard.press(key);
  await page.waitForTimeout(300);
  for (const id of [ids.scanner, ids.desk, ids.training, ids.blog]) assert.equal(decisionWithTrail(store, YOU, id)!.decision.state, "open");
});

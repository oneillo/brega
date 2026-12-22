// Security review of Batch 36 (security/decisions.md): can the Decisions tab
// send an answer, or words with one, that the person didn't give for that
// decision? The real window, hidden, on a throwaway data folder; it never takes
// the Mac's focus. Decisions are put in as an agent session puts them
// (askDecision). Each test fails while its finding stands.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { decisionWithTrail } from "../src/store/decide.ts";
import { ask, asking } from "./helpers/decisions.ts";
import { window as YOU } from "./helpers/store-setup.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { firstDrawn } from "./window-lists-screen.ts";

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

test("B36-S1: words typed in one decision's box don't go with the next one he opens and answers, nor onto its task", async (t) => {
  let ids = { desk: 0, scanner: 0, task: 0 };
  const { page, store } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (s) => {
      const task = s.addTask(YOU, { title: "Set up the office" });
      const desk = ask(s, asking("Home office", "Buy the second standing desk now, at $420?"), new Date(Date.now() - 3_600_000)).id;
      const scanner = ask(s, asking("Home office", "Cancel the old scanner's cloud plan?", { reason: "deletes_data", task: task.id })).id;
      ids = { desk, scanner, task: task.id };
    },
  });
  await firstDrawn(page);
  await openDecisions(page);
  await openOne(page, ids.desk);
  // The person starts a note on the desk, then opens the scanner straight from its row, without closing the desk.
  await pane(page).locator(".decision-words").fill("Only if the old one sells first.");
  await openOne(page, ids.scanner);
  await page.waitForTimeout(600);
  await pane(page).locator(".decision-answer.primary").click();
  await eventually(() => decisionWithTrail(store, YOU, ids.scanner)!.decision.state === "answered", 5_000, "the scanner answered");
  assert.equal(decisionWithTrail(store, YOU, ids.scanner)!.decision.answer?.words, "", "his note on the desk went with the scanner's answer");
  const onTask = store.trail(YOU, ids.task).at(-1)!.text;
  assert.doesNotMatch(onTask, /old one sells/, `and onto the scanner's task: ${onTask}`);
});

test("B36-S2: after Change my answer, a second Return doesn't change his answer to the first option", async (t) => {
  let id = 0;
  const { page, store } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (s) => void (id = ask(s, asking("Home office", "Buy the second standing desk now, at $420?")).id),
  });
  await firstDrawn(page);
  await openDecisions(page);
  await openOne(page, id);
  await page.waitForTimeout(600);
  // The person chooses the second option.
  await pane(page).locator(".decision-answer:not(.primary)").click();
  await eventually(() => decisionWithTrail(store, YOU, id)!.decision.answer?.option === 1, 5_000, "the second option chosen");
  // With the keys, the person presses Change my answer: Return, and a second Return, as a double press.
  await pane(page).locator(".decision-change").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(800);
  const now = decisionWithTrail(store, YOU, id)!.decision;
  assert.equal(now.answer?.option, 1, "the second Return landed on the first option's button the redraw had just put the keys on, and changed his answer");
});

test("B36-S9 (retest): on an open decision's row, a quick double Return doesn't answer it", async (t) => {
  let id = 0;
  const { page, store } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (s) => void (id = ask(s, asking("Home office", "Buy the second standing desk now, at $420?", { pick: 1 })).id),
  });
  await firstDrawn(page);
  await openDecisions(page);
  await openOne(page, id);
  await page.waitForTimeout(600);
  // The keys on its row: Return takes them into the decision, onto its first button, and a second Return presses it.
  await row(page, id).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(800);
  const now = decisionWithTrail(store, YOU, id)!.decision;
  assert.equal(now.state, "open", `a double Return answered it: option ${(now.answer?.option ?? -1) + 1}, not the pick`);
});

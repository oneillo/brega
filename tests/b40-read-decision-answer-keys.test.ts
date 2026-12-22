// Batch 40 read, finding on the keys after an answer (src/renderer/decisions/index.ts,
// renderDecision): answering a decision from the keyboard takes its answer
// buttons off the screen, and the keys with them. They must land somewhere in
// the window (Change my answer, the notice's Undo or the decision's row), as
// Approve leaves them on Start, not on nothing.
//
// The real window, hidden, on a throwaway data folder: it never takes the Mac's focus.
import test from "node:test";
import assert from "node:assert/strict";
import { decisionWithTrail } from "../src/store/decide.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { ask, asking } from "./helpers/decisions.ts";
import { window as YOU } from "./helpers/store-setup.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { firstDrawn } from "./window-lists-screen.ts";

test("B40: answering a decision with the keys leaves them somewhere in the window", async (t) => {
  let id = 0;
  const { page, store } = await launchApp(t, { env: { TASKS_AGENTS_DIR: TEST_AGENTS }, prepare: (s) => void (id = ask(s, asking("Home office", "Buy the second standing desk now, at $420?")).id) });
  await firstDrawn(page);
  await page.click("#tabs [data-tab='decisions']");
  await page.waitForFunction(() => document.getElementById("view")!.dataset.tab === "decisions");
  await page.focus("#tabs [data-tab='decisions']");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.waitForSelector(`#detail-decision .decision-open[data-decision-id="${id}"]`);
  // Return on the open row goes into its details, onto the pick's button.
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.activeElement?.classList.contains("decision-answer") === true);
  // Past the moment a button newly under the keys does nothing.
  await page.waitForTimeout(700);
  await page.keyboard.press("Enter");
  await eventually(() => decisionWithTrail(store, YOU, id)!.decision.state === "answered", 5_000, "Return on OK, go with this answers it");
  await page.waitForSelector("#detail-decision .decision-answer-box");
  await page.waitForTimeout(300);
  const keysOn = await page.evaluate(() => {
    const el = document.activeElement;
    return el === null || el === document.body ? "nothing" : `${el.tagName.toLowerCase()}.${String(el.className)}`;
  });
  assert.notEqual(keysOn, "nothing", "after the answer, the keys are on something in the window");
});

// Batch 11, G-14 (keys-only K-12), a change to how the person works: Tasks, Review
// and Done are one Tab stop, as tabs are on the Mac. Tab reaches the tab in
// front; Left Arrow and Right Arrow move to the one beside it, round from
// the last to the first, Home and End to the first and the last, and the tab
// the keys reach is shown, as a click would. The tab list has a name, and
// each tab says which part of the window it shows. Help says so in a line.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { axTree, nodeFor } from "./helpers/access-tree.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { CLI, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

/** Where the keys are, and which tab is in front with the list it shows. */
const now = (page: Page) =>
  page.evaluate(() => ({
    keys: (document.activeElement as HTMLElement | null)?.dataset.tab ?? (document.activeElement as HTMLElement | null)?.className ?? null,
    shown: (document.querySelector("#tabs [aria-selected='true']") as HTMLElement | null)?.dataset.tab ?? null,
    list: document.getElementById("view")?.getAttribute("aria-label") ?? null,
  }));

const LIST = { tasks: "Tasks", review: "Review", decisions: "Decisions", done: "Done" } as const;

/** Press a key, then wait until the keys are on that tab and it shows its list. */
async function pressTo(page: Page, key: string, tab: keyof typeof LIST): Promise<void> {
  await page.keyboard.press(key);
  let last = await now(page);
  try {
    await eventually(async () => {
      last = await now(page);
      return last.keys === tab && last.shown === tab && last.list === LIST[tab];
    }, 5_000, `${key} to ${tab}`);
  } catch {
    assert.deepEqual(last, { keys: tab, shown: tab, list: LIST[tab] }, `${key}: the keys on ${tab}, and its list shown`);
  }
}

test("the tabs are one Tab stop; Left, Right, Home and End move between them and show each", async (t) => {
  const { page } = await launchApp(t, { prepare: (store) => void store.addTask(CLI, { title: "Call the plumber", due: TODAY }) });
  await firstDrawn(page);

  // Only the tab in front is reached by Tab: from it, Tab leaves the tabs, and Shift-Tab comes back to it.
  const stops = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#tabs [role='tab']")].filter((tab) => tab.tabIndex >= 0).map((tab) => tab.dataset.tab));
  assert.deepEqual(await stops(), ["tasks"], "one Tab stop, the tab in front");
  await page.focus("#tabs [data-tab='tasks']");
  await page.keyboard.press("Tab");
  assert.equal((await now(page)).keys !== "review", true, "Tab goes past Review");
  assert.equal(await page.evaluate(() => document.activeElement?.closest("#tabs") ?? null), null, "Tab leaves the tabs");
  await page.keyboard.press("Shift+Tab");
  assert.equal((await now(page)).keys, "tasks", "Shift-Tab comes back to the tab in front");

  // The arrows move, and show what they reach.
  await pressTo(page, "ArrowRight", "review");
  await pressTo(page, "ArrowRight", "decisions");
  await pressTo(page, "ArrowRight", "done");
  await pressTo(page, "ArrowRight", "tasks"); // round to the first
  await pressTo(page, "ArrowLeft", "done"); // and back round to the last
  await pressTo(page, "Home", "tasks");
  await pressTo(page, "End", "done");
  assert.deepEqual(await stops(), ["done"], "the Tab stop follows the tab in front");

  // VoiceOver: the tab list is named, and each tab names the part it shows.
  const nodes = await axTree(page);
  const list = await nodeFor(page, nodes, "#tabs");
  assert.deepEqual([list?.role, list?.name], ["tablist", "Lists"]);
  const controls = await page.evaluate(() => [...document.querySelectorAll("#tabs [role='tab']")].map((tab) => tab.getAttribute("aria-controls")));
  assert.deepEqual(controls, ["view", "view", "view", "view"], "each tab points at the list it shows");
});

test("Help says the arrows move between the tabs", () => {
  const keys = HELP_BODY.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
  assert.ok(keys.includes("Left Arrow and Right Arrow move between the tabs."));
});

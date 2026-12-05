// Batch 11, G-12 (keys-only K-10 and K-14): Help by keys. A contents link
// puts the keys on its part's heading, so VoiceOver says where the person is and Tab
// goes on from there, not from the contents. Keys says how to get into a task's details and back
// (builder K's lines), how to move the line between the list and the
// details, that Start needs a task open, and which menus hold the keys.
// Where a key works too, "Click" says so where it matters. Help stays short
// (tests/words-help.test.ts holds its length).
import test from "node:test";
import assert from "node:assert/strict";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { axTree, nodeFor } from "./helpers/access-tree.ts";
import { launchApp } from "./helpers/window.ts";
import { chooseMenu } from "./window-edit-helpers.ts";

/** The page's words, as the person reads them. */
const text = () => HELP_BODY.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");

test("Keys says how to reach a task's details and come back, move the divider, and where each key is", () => {
  const keys = text().slice(text().indexOf("Keys Most keys"));
  for (const words of [
    // Most, not every: the arrows and Space have no menu item (review, R-5).
    "Most keys are in a menu (View, Task, Edit or File)",
    "Escape leaves the box.",
    // Escape as it behaves (review, R-7): from a box of the details, back to the task's row; else it closes the task.
    "Return opens the task, and again goes into its details. Escape closes it, then leaves a search; in a box of its details, it first goes back to the task's row.",
    // Batch 13, item 1, a change to how the person works: goes with it if it is reverted.
    "Space ticks its box. Left Arrow goes to the group's name.",
    "With a task open, Command-R starts the agent its Start button names.",
    "D puts you in Defer until, where Return saves the day and takes you back.",
    // Since Batch 27 (S-15), under the subheading The divider, in the words of the divider's own tip.
    "The divider Left Arrow and Right Arrow make the list narrower or wider.",
    "never on one waiting for your OK: a notice says so.",
    // Builder K's G-8, a change to how the person works: goes with it if it is reverted.
    "Down Arrow and Up Arrow move through the list, stopping on a closed group or \"5 more\": Return opens it.",
    // Still true since Batch 13 (review, R-4): with a task open, the arrows open the task they move to.
    "Return opens it. An open task follows.",
  ]) {
    assert.ok(keys.includes(words), words);
  }
  // Where a key works too, the page says so: opening a task, and a link in the notes.
  assert.ok(text().includes("Click a task, or press Return on it, to see and change its details."));
  assert.ok(text().includes("Return on a link opens it too."));
});

test("a contents link puts the keys on its part's heading, and VoiceOver is given that heading", async (t) => {
  const { app } = await launchApp(t);
  const [help] = await Promise.all([app.waitForEvent("window"), chooseMenu(app, "help")]);
  await help.locator(".help-contents a").first().waitFor({ state: "attached" });
  await help.focus('.help-contents a[href="#help-working"]');
  await help.keyboard.press("Enter");
  await help.waitForFunction(() => location.hash === "#help-working", undefined, { timeout: 5_000 });
  assert.equal(await help.evaluate(() => document.activeElement?.id ?? null), "help-working", "the keys on the part's heading, not left on the contents");
  const heading = await nodeFor(help, await axTree(help), "#help-working");
  assert.deepEqual([heading?.role, heading?.name, heading?.props.focused], ["heading", "Working with tasks", true], "VoiceOver says where the person is");
});

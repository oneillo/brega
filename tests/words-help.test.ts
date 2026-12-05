// Batch 10 (builder W), F-31: Help starts with contents that jump to each
// part, with plain links on a page that still runs no script, and it says
// what it left out: View > Appearance, each part of a task's details (Who,
// Suggested agent and its guess, the trail, Show in Rex, an agent working
// now), how a task an agent handed back or stopped on shows, and the line
// "isn't an agent on this Mac". It read shorter than before, not longer,
// until Batch 31 asked it to say more (see the cap below).
import test from "node:test";
import assert from "node:assert/strict";
import { HANDOFFS_PER_DAY } from "../src/launch/handoffs.ts";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { SHOWN_IN_GROUP } from "../src/renderer/lists/index.ts";
import { DEFAULT_KEEP } from "../src/store/copies.ts";
import { REVIEW_DAYS } from "../src/store/groups.ts";
import { launchApp } from "./helpers/window.ts";
import { chooseMenu } from "./window-edit-helpers.ts";

/** The page's words as the person reads them, the diagram and the contents left out. */
const words = () =>
  HELP_BODY.replace(/<figure[\s\S]*?<\/figure>/, "")
    .replace(/<nav[\s\S]*?<\/nav>/, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&gt;/g, ">")
    .replace(/&[a-z]+;/g, "x")
    .replace(/\s+/g, " ")
    .replace(/ ([,.:])/g, "$1") // A tag's space before its punctuation: "<strong>Mine</strong>," reads "Mine,".
    .trim();

test("Help says what it left out, in a few plain words each", () => {
  const text = words();
  for (const said of [
    "View > Appearance shows the window light, dark, or matching the Mac.",
    "Who has the task: you or an agent. Choosing an agent moves it under Agents and starts nothing",
    // Since Batch 13 (L-4) it is said once, by greyed Start, whether the agent is under Who or suggested.
    // Since Batch 17, in the words the window shows (Batch 7's leftover).
    'An agent this Mac lacks is marked "isn\'t an agent on this Mac", and Start is greyed.',
    // Since Batch 15: after Suggested agent, Start offers the agent that stopped before finishing; the guess shows only when Start offers it.
    // Since Batch 23 (B23-13): the agent under Who comes before them both, as startWith (src/launch/agents.ts) has it.
    "Start offers the agent under Who, then the Suggested agent, then one that stopped before finishing. Until you pick one, it may guess from the words.",
    "lists every change: who made it and when. Nobody can change or remove a line on it.",
    "While an agent works on a task, its row and its details say so. Show in Rex brings that agent's tab forward.",
    "When an agent hands a task back, or stops before it is done, the top of the task's details says so and why.",
    "Deferred past its due day, a task comes back past due.",
  ]) {
    assert.ok(text.includes(said), said);
  }
  // Before Batch 10 it was about 1,350 words with the parts above missing; the contents are for jumping, not reading.
  // Since Batch 23 the count no longer takes a tag's space before a comma or full stop for a word,
  // so the same cap of 1,350 reads 1,331 (Help before Batch 23: 1,348 counted the old way, 1,329 this way).
  // That held to Batch 31, when Help was at 1,330. Batch 31 (roadmap item 2, and its review's B31-R1, R2
  // and R4) asks Help to say what Start's session can't do on a task whose words may be someone else's:
  // that brought it to 1,394. So since then the cap is that count with a few words' room, and it only
  // moves when a batch asks Help to say more, with the reason here. A call for the owner in that batch's
  // Log: this, or cut other parts of Help to stay under the old cap.
  // Batch 34 (roadmap item 3; spec.md, "Apple Reminders") asks Help to explain Apple Reminders to a
  // newcomer: what it is for, the one-place rule, setting up, sharing, the permission, what agents can
  // and can't do, the 15 minutes, and what to do when a list is gone or macOS asks again. Its part,
  // kept to six short lines, brought Help from 1,399 to 1,627, so the cap was 1,630. Batch 34's security
  // review (B34-S1) asks Help to say in one sentence that a session started with the nobody-watching mark
  // can't write to Reminders: 17 words, to 1,644, so the cap was 1,647.
  // Batch 36 (roadmap item 3; spec.md, "Decisions: the calls only he can make") asks Help to explain the
  // Decisions tab to a newcomer: what a decision is and isn't, the nine reasons by name, what each holds,
  // the three ways to answer with Undo and "Change my answer", what an answer does and doesn't do, "Closed
  // this week", "Not confirmed" and the caps. Its part, six short lines, and the tab in "Your lists" and the
  // keys, less a repeated line in Agents, brought Help from 1,644 to 1,875 once the keys table has
  // Command-3 for Decisions (1,873 before), so the cap is now 1,878. The rest of Help is held word for word
  // by other tests, so it was not cut to make room.
  // Batch 37 (roadmap item 1; spec.md, "On his phone") asks Help to say a session he opened can record his
  // answer, how it is marked, who can't (the asker, a session Brega started, a relay's, the command line),
  // the three window-only reasons, and that the mark can be got round by a session with a shell. One line
  // in place of "Only you answer, here", cut to its shortest: 1,875 to 1,915, so the cap is now 1,918.
  // Batch 38 (roadmap item 1) gives Brega a scheduler of its own, one switch in Settings, and asks Help
  // to name it: one sentence after the hand-off line, "Brega does, once you turn on Start hand-offs at
  // their time in Settings." 1,918 to 1,931, so the cap was 1,931.
  // Batch 39 (review B39-9, B39-12, B39-16, B39-20) asks Help to say how to stop a running hand-off,
  // that your own Claude Code settings still count for one, what a relay is where Help names one, and
  // "20 nov" among the days: 80 words, 1,931 to 2,011, so the cap is now 2,011.
  const count = text.split(" ").length;
  assert.ok(count <= 2_011, `no longer than Batch 39 left it, give or take a few words (${count} words, at most 2,011)`);
});

test("Help's numbers are the code's, so a change to one fails here until Help says it too", () => {
  // As the README's are (tests/readme-commands.test.ts). Batch 23, B23-7.
  const text = words();
  const counted = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
  for (const said of [
    `An open group shows ${counted[SHOWN_IN_GROUP]} tasks`,
    `at most ${HANDOFFS_PER_DAY} a day`,
    `It leaves after ${REVIEW_DAYS} days.`,
    `keeps the last ${DEFAULT_KEEP},`,
  ]) {
    assert.ok(text.includes(said), said);
  }
});

test("Help says the switch is remembered and the order Start offers agents in, as the spec does", () => {
  // Batch 23, B23-12 and B23-13: spec.md's "Yours first" and "One click".
  const text = words();
  assert.ok(text.includes("The window opens on Mine, the tasks that depend on you, until you choose another."), "the switch is remembered");
  assert.ok(!text.includes("The window opens on Mine, the tasks that depend on you."), "not that it always opens on Mine");
  assert.ok(!text.includes("Start offers first"), "not that the suggested agent comes before Who");
});

test("contents at the top jump to each part with plain links, one for every part, in order", () => {
  const nav = /<nav class="help-contents"[^>]*>([\s\S]*?)<\/nav>/.exec(HELP_BODY);
  assert.ok(nav, "contents at the top");
  assert.ok(HELP_BODY.indexOf("<nav") < HELP_BODY.indexOf("<h2"), "before the first part");
  const links = [...nav[1]!.matchAll(/<a href="#([^"]+)">([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]);
  // Batch 11 (G-12): a heading may carry more after its id (tabindex, so a contents link puts the keys on it).
  const parts = [...HELP_BODY.matchAll(/<h2 id="([^"]+)"[^>]*>([^<]+)<\/h2>/g)].map((m) => [m[1], m[2]]);
  assert.ok(parts.length >= 10, "every part has a heading with an id");
  assert.deepEqual(links, parts, "one link for each part, named as its heading");
  assert.ok(!/<h2>/.test(HELP_BODY), "no part without an id to jump to");
});

test("in Help's own window a contents link jumps to its part and the page stays as it was", async (t) => {
  const { app } = await launchApp(t);
  const [help] = await Promise.all([app.waitForEvent("window"), chooseMenu(app, "help")]);
  await help.locator(".help-contents a").first().waitFor({ state: "attached" });
  const before = help.url();
  await help.click('.help-contents a[href="#help-agents"]');
  await help.waitForFunction(() => location.hash === "#help-agents" && window.scrollY > 0, undefined, { timeout: 5_000 });
  const after = await help.evaluate(() => ({ top: Math.round(document.getElementById("help-agents")!.getBoundingClientRect().top), scripts: document.scripts.length }));
  assert.ok(after.top < 40, `the part is at the top of the window (${after.top})`);
  assert.equal(after.scripts, 0, "still no script");
  assert.equal(help.url(), `${before}#help-agents`, "the same page");
  const windows = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  assert.equal(windows, 2, "no other window opened");
});

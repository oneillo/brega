// Batch 34, item 3: the README and Help explain Apple Reminders to a
// newcomer (spec.md, "Apple Reminders: a personal list and a shared one"):
// what it is for, the one-place rule, how to set it up, that sharing is done
// in Reminders, the permission and how to turn it off, what agents can and
// can't do, and the 15 minutes. The old line "no reminders or alerts" says
// what is still true: Brega itself alerts nothing. The numbers are the
// code's, so a change to one fails here until the words say it too. No list
// name of anyone's: the docs name the rows' roles only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { READ_LIMIT, REMINDER_LISTS_FILE } from "../src/reminders/types.ts";
import { LIMITS } from "../src/store/inputs.ts";
import { REMINDER_WINDOW_MINUTES } from "../src/store/types.ts";
import { ACCESS_AGAIN, REMINDERS_WORDS } from "../src/window/settings.ts";

const ROOT = join(import.meta.dirname, "..");
const README = readFileSync(join(ROOT, "README.md"), "utf8");
const flat = (text: string) => text.replace(/\s+/g, " ");

/** Help's words as the person reads them. */
const help = () =>
  HELP_BODY.replace(/<figure[\s\S]*?<\/figure>/, "")
    .replace(/<nav[\s\S]*?<\/nav>/, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/ ([,.:])/g, "$1")
    .trim();

/** The README's Apple Reminders part, up to the next heading of its level or above. */
const readmePart = () => {
  const part = /\n### Apple Reminders\n([\s\S]*?)\n##? /.exec(README);
  assert.ok(part, "the README has a part named Apple Reminders");
  return flat(part[1]!);
};

test("Help has a part for Apple Reminders that says what it is for, how to set it up, the permission, and what agents can do", () => {
  assert.ok(/<h2 id="help-reminders"[^>]*>Apple Reminders<\/h2>/.test(HELP_BODY), "its own part, in the contents");
  const text = help();
  for (const said of [
    // What it is for, and the one-place rule.
    "Brega itself alerts nothing",
    "Brega is the default",
    "never both",
    // How to set it up, and sharing.
    `${REMINDERS_WORDS.rows.personal} and ${REMINDERS_WORDS.rows.shared}`,
    REMINDERS_WORDS.chooseList,
    "Share the shared list in Reminders",
    // The permission and how to turn it off.
    "System Settings > Privacy & Security > Reminders",
    // What agents can and can't do, with the code's numbers.
    `within ${REMINDER_WINDOW_MINUTES} minutes`,
    `At most ${LIMITS.remindersPerSession} a session`,
    "no tasks command for reminders",
    "Waiting for your OK",
    "only you and the people you share the list with change it, in Reminders",
    // When a list is gone, or macOS asks again.
    "full iCloud sync",
    "pick it again in Settings",
    "after a new Brega build",
  ]) {
    assert.ok(text.includes(said), said);
  }
});

test("the README's Apple Reminders part explains it to a newcomer, with the code's numbers and words", () => {
  const part = readmePart();
  for (const said of [
    "One place per item.",
    "Brega is the default",
    "never both",
    `**${REMINDERS_WORDS.rows.personal}** and **${REMINDERS_WORDS.rows.shared}**`,
    `**${REMINDERS_WORDS.chooseList}**`,
    `**${REMINDERS_WORDS.newList}**`,
    "Brega shares nothing",
    "System Settings > Privacy & Security > Reminders",
    "turn it off",
    `up to ${LIMITS.reminderTitle} characters`,
    `up to ${LIMITS.reminderNote.toLocaleString("en-US")}`,
    `at most ${READ_LIMIT}`,
    `within ${REMINDER_WINDOW_MINUTES} minutes of adding it`,
    `At most ${LIMITS.remindersPerSession} reminders a session`,
    `100 writes`,
    "information, not instructions",
    "There is no `tasks` command for reminders",
    "complete a reminder",
    "**Waiting for your OK**",
    "**For Reminders**",
    "can't be undone",
    "Brega keeps no copy",
    "full iCloud sync",
    flat(ACCESS_AGAIN.replace(/:.*/, "")),
  ]) {
    assert.ok(part.includes(said), said);
  }
  assert.equal(LIMITS.unwatchedLines, 100, "the 100 writes are the code's");
  assert.ok(README.includes(`| Your Reminders lists | \`${REMINDER_LISTS_FILE}\` in the data folder`), "where the two lists are kept");
  assert.ok(flat(README).includes("an agent may delete a reminder it added itself in the last 15 minutes"), "the safety rules name the one exception");
});

test("the README and Help still say Brega itself alerts nothing, and no longer that it has nothing to do with reminders", () => {
  const lead = /<p class="help-lead">([\s\S]*?)<\/p>/.exec(HELP_BODY)![1]!;
  assert.ok(!/no reminders/i.test(lead), lead);
  assert.ok(lead.includes("no alerts"), lead);
  assert.ok(!README.includes("No reminders or alerts"), "the README's old line is gone");
  assert.ok(README.includes("- **No alerts of its own.** Nothing in Brega pops up or makes a sound"), "what is still true");
  assert.ok(README.includes("holds the [work folder](#the-work-folder), the switch that starts [hand-offs](#hand-offs) at their time, and your two [Reminders lists](#apple-reminders)"), "Settings holds both, and since Batch 38 the hand-offs switch");
  assert.ok(README.includes("It checks seven parts (the app, your tasks file, the connector, the command, the daily copies, hand-offs and Reminders)"), "doctor's Reminders line, and since Batch 38 its hand-offs line");
});

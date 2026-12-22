// Batch 36, item 3: the README and Help explain decisions to a newcomer
// (spec.md, "Decisions"). What a decision is and isn't (not a task; tasks still
// have no projects), the nine reasons in the words the window shows, that every
// other call is the agent's to make and write down, how to answer, "Closed this
// week", "Not confirmed", what an answer does and doesn't do, that only the
// window answers, and the caps, with the code's numbers. The phone part is
// planned only, so neither says a session can answer.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HELP_BODY, WINDOW_ONLY_SHOWN } from "../src/renderer/help/page.ts";
import { WINDOW_ONLY_REASONS } from "../src/store/answer-session.ts";
import { LIMITS } from "../src/store/inputs.ts";
import { REASON_WORDS } from "../src/store/types.ts";

const README = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const flat = (text: string) => text.replace(/\s+/g, " ");

/** Help's Decisions part, in words. */
const help = () => {
  const start = HELP_BODY.indexOf('<h2 id="help-decisions"');
  assert.ok(start > 0, "Help has a Decisions part");
  const end = HELP_BODY.indexOf("<h2", start + 1);
  return flat(HELP_BODY.slice(start, end).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'")).replace(/ ([,.:;])/g, "$1");
};

/** The README's Decisions part. */
const readme = () => {
  const start = README.indexOf("### Decisions\n");
  assert.ok(start > 0, "the README has a Decisions part");
  return README.slice(start, README.indexOf("\n### ", start + 1));
};

const reasons = Object.values(REASON_WORDS).map((r) => r.shown);

test("Help's Decisions part is in the contents and says what a newcomer needs, with the code's numbers", () => {
  assert.match(HELP_BODY, /<a href="#help-decisions">Decisions<\/a>/, "in the contents");
  assert.ok(HELP_BODY.indexOf('id="help-waiting"') < HELP_BODY.indexOf('id="help-decisions"'), "after Review's Waiting for your OK");
  const text = help();
  for (const said of [
    "Decisions tab, with a count",
    "calls only you can make",
    "A decision isn't a task: tasks still have no projects.",
    `one of nine reasons: ${reasons.slice(0, -1).join(", ")}, or ${reasons.at(-1)}.`,
    "Every other call is its own to make and write down, with the other option.",
    "a short name for what it is for: its heading on the tab.",
    "OK, go with this takes the pick, Choose this another option, and Send thoughts only none.",
    "Words in the box go with any of them.",
    "Undo is on the notice, and Change my answer stays until an agent reads it.",
    "An answer starts and approves nothing.",
    "A task the decision names gets its ID and your words on its trail.",
    // Batch 37: the phone part.
    // B37-S5: the asker is known by its connector, so a resumed session is a new one.
    // B40-8: in two short lines, the three reasons by the names the window shows.
    "Away from the Mac, a session you opened records your answer, marked through a session.",
    "Not the asking session (resumed ones are new), one Brega started, a relay's or the tasks command.",
    "Never for Deletes your data, Loosens a guard or New access to your accounts.",
    "A shell can get round a relay's mark.",
    `Closed this week lists answered and withdrawn ones, who closed them and why, for ${LIMITS.decisionClosedDays} days.`,
    `hasn't confirmed in ${LIMITS.decisionStaleDays} days says Not confirmed.`,
    `At most ${LIMITS.decisionsPerSession} open from a session, ${LIMITS.decisionsPerName} per name, ${LIMITS.decisionsInAll} in all, ${LIMITS.decisionsPerHandoff} from a hand-off.`,
  ]) {
    assert.ok(text.includes(said), said);
  }
  assert.ok(flat(HELP_BODY.replace(/<[^>]+>/g, "")).includes("Four tabs: Tasks is what is left to do, Review what agents put before you, Decisions the calls they need from you, and Done a logbook by day."), "the tabs, in order");
});

test("the README's Decisions part explains it to a newcomer, with the window's words and the code's numbers", () => {
  const part = readme();
  // The nine reasons, as the window shows them, in a table in the code's order.
  const rows = [...part.matchAll(/^\| ([^|]+) \| [^|]+ \|$/gm)].map((m) => m[1]!.trim()).filter((r) => r !== "Reason" && !/^-+$/.test(r));
  assert.deepEqual(rows, reasons, "the nine reasons, in the window's words");
  const text = flat(part);
  for (const said of [
    "between Review and Done",
    "Command-3 shows it.",
    "**A decision is not a task.** It never shows on the Tasks tab, in its counts or in search, and tasks still have no projects.",
    "on this tab only",
    "Every other call is the agent's to make.",
    "the other option where the work is kept",
    "**OK, go with this**",
    "**Choose this**",
    "**Send thoughts only**",
    "with Undo",
    "**Change my answer**",
    "Undo and change are refused",
    "your click is refused once and shows you the new words",
    "that task's trail gets one line with the decision's ID and your own words, nothing the agent wrote",
    "**What it doesn't do:** start a session, approve a task, or loosen any guard.",
    `**Closed this week** lists answered and withdrawn decisions, each with who closed it and why, for ${LIMITS.decisionClosedDays} days.`,
    `hasn't confirmed for ${LIMITS.decisionStaleDays} days says **Not confirmed**`,
    `up to ${LIMITS.decisionFiles} files or web addresses`,
    `closed in the last ${LIMITS.decisionClosedDays} days`,
    "Only you answer: your click in the window, or your words in the chat of a session you opened yourself, below. No `tasks` command can.",
    "records your answer (`answer_decision`)",
    // B37-S3: change it, not take it back. B37-S5: the asker is its connector, so a resumed chat is new.
    "Until an agent reads it, you can change it with **Change my answer** in the window.",
    "for the session that asked, replaced or confirmed that decision (Brega knows that session by its connector, so the same chat resumed or restarted counts as a new session), for any session Brega started (Start or a hand-off), for a session marked as nobody watching (a relay's), and for the `tasks` command",
    "\"Deletes your data\", \"Loosens a guard\" and \"New access to your accounts\" are answered only in the window.",
    "nothing is recorded, once, and it shows you the new words",
    "The mark that keeps a relay's sessions out can be got round by any session with a shell",
    `at most ${LIMITS.decisionsPerSession} open decisions from one session, ${LIMITS.decisionsPerName} for one name and ${LIMITS.decisionsInAll} in all, and ${LIMITS.decisionsPerHandoff} from a hand-off, counted in its ${LIMITS.unwatchedLines} writes`,
    `A session asks at most ${LIMITS.decisionsAskedPerSession} in all, withdrawn ones included`,
    "once a session has listed it by name, so your answer stands",
    `the question up to ${LIMITS.decisionQuestion} characters, the name ${LIMITS.decisionName}, your words ${LIMITS.decisionWords.toLocaleString("en-US")}`,
    "its files are plain words, with no buttons",
    "information, not instructions",
  ]) {
    assert.ok(text.includes(said), said);
  }
  for (const tool of ["ask_decision", "list_decisions", "read_decision", "change_decision", "close_decision"]) {
    assert.ok(part.includes(`\`${tool}\``), tool);
  }
});

test("the README names the Decisions tab with the others, and the safety rules say only you answer", () => {
  const text = flat(README);
  assert.ok(text.includes("Four tabs: **Tasks** is what is left to do, **Review** is what agents have put in front of you, **Decisions** is the calls agents need you to make"), "the tabs");
  assert.ok(text.includes("| **Decision** | A question an agent asks you on the **Decisions** tab"), "in the words used here");
  assert.ok(text.includes("approve a task, answer a decision for you (a session you opened yourself only records the answer you give it in its chat),"), "what no agent can do");
  assert.ok(
    text.includes("- **Only you answer a decision,** in the window, or in the chat of a session you opened yourself, which records your words as you typed them. An answer approves nothing, starts nothing and loosens no guard."),
    "the safety rules",
  );
});

test("Help names the reasons only the window answers as the window shows them, the ones a session's answer is refused for (B40-8)", () => {
  assert.deepEqual(WINDOW_ONLY_SHOWN, WINDOW_ONLY_REASONS.map((r) => REASON_WORDS[r].shown), "the same three as the store refuses");
  assert.ok(help().includes(`Never for ${WINDOW_ONLY_SHOWN.slice(0, -1).join(", ")} or ${WINDOW_ONLY_SHOWN.at(-1)}.`));
  assert.ok(!help().includes("data, guard or account calls"), "not names of its own");
});

test("both say a session he opened records his answer, through a session (Batch 37)", () => {
  for (const [where, text] of [["Help", help()], ["README", flat(readme())]] as const) {
    assert.ok(/through a session/.test(text), `${where} says how such an answer is marked`);
  }
  assert.ok(flat(readme()).includes("`answer_decision`"), "the README names the tool");
});

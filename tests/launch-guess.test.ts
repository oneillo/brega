// Batch 13, item 5 (Batch 11's L-3: "Water the plants" guessed Trainer):
// Start's guess is made only when the match is strong, and otherwise Start
// names plain Claude. Still a match of the task's words against what each
// agent says it is for, with no model call (T14).
//
// Thirty made-up tasks, each with the agent a person would pick, or none
// (plain Claude), against the window tests' three agents and one more made
// up here (a researcher). Each row also has the guess the match of Batch 12
// made (6357b25), kept as it was then, and the guess now, which the test
// checks.
import test from "node:test";
import assert from "node:assert/strict";
import { listAgents, PLAIN_CLAUDE, startWith, suggestAgent, wordGuess, type AgentChoice } from "../src/launch/agents.ts";
import { AGENT_FILES } from "./helpers/launch-standins.ts";
import { scratchStore, window } from "./helpers/store-setup.ts";

/** The window tests' agents (helpers/launch-standins.ts), as L-3 saw them. */
const WINDOWS: AgentChoice[] = Object.values(AGENT_FILES).map((text) => {
  const name = /name: (\S+)/.exec(text)![1]!;
  const about = /description: >\n((?:  .*\n)+)/.exec(text)?.[1]!.replace(/\s+/g, " ").trim() ?? /description: (.*)/.exec(text)![1]!;
  return { name, label: name, about };
});

/** Those, plain Claude, and one more made up for this list: four agents, as a personal setup might have. */
const AGENTS: AgentChoice[] = [
  ...listAgents(null),
  ...WINDOWS,
  { name: "researcher", label: "Researcher", about: "Looks into a question: finds sources, compares options and sums up what it found, with links." },
];

type Pick = string | null;
/** Title, notes, the agent a person would pick (null: plain Claude), the guess in Batch 12, the guess now. */
const TASKS: [string, string, Pick, Pick, Pick][] = [
  ["Draft the blog intro", "", "writer", "writer", "writer"],
  ["Edit the November newsletter", "", "writer", "writer", "writer"],
  ["Blog post about my training block", "", "writer", "trainer", null],
  ["Write the conference abstract", "", "writer", null, "writer"],
  ["Pick a title for the garden post", "", "writer", "writer", "writer"],
  ["Look over my draft", "The essay about working from home. Mostly the intro.", "writer", "writer", "writer"],
  ["Plan next month's training block", "", "trainer", "trainer", "trainer"],
  ["Adjust my workouts around the sore shoulder", "", "trainer", "trainer", "trainer"],
  ["Log today's lifts", "", "trainer", "trainer", "trainer"],
  ["Swap squats for something easier on the knee", "", "trainer", null, null],
  ["Rebalance the retirement accounts", "", "money-helper", "money-helper", "money-helper"],
  ["Check the budget for the gym membership", "", "money-helper", "money-helper", null],
  ["Gather the papers for taxes", "", "money-helper", null, "money-helper"],
  ["Look into this", "Move more into savings before the year ends.", "money-helper", null, null],
  ["Compare standing desks under $400", "", "researcher", "researcher", "researcher"],
  ["Find sources on intermittent fasting", "", "researcher", "researcher", "researcher"],
  ["Research robot vacuums for the flat", "", "researcher", "researcher", "researcher"],
  ["Water the plants", "The ferns in the study need it most.", null, "trainer", null],
  ["Call the plumber", "", null, null, null],
  ["Post the package to Ana", "", null, null, null],
  ["Plan the week", "", null, null, null],
  ["Plan the Lisbon trip", "", null, null, null],
  ["Clean the house gutters", "", null, null, null],
  ["Read the essay Sam sent", "", null, "writer", "writer"],
  ["Buy cat food", "", null, null, null],
  ["Return the library books", "", null, null, null],
  ["Reply to Dana about the offsite dates", "", null, null, null],
  ["Fix the squeaky door", "", null, null, null],
  ["Book the car in for its service", "", null, null, null],
  ["Renew the passports", "Both expire in March.", null, null, null],
];

/** Right, wrong, and no guess, against what a person would pick. */
function counts(guesses: Pick[]): { right: number; wrong: number; none: number } {
  const c = { right: 0, wrong: 0, none: 0 };
  guesses.forEach((got, i) => {
    const want = TASKS[i]![2];
    if (got === want) c.right++;
    else if (got === null) c.none++;
    else c.wrong++;
  });
  return c;
}

test("on thirty made-up tasks, the guess is right more often and wrong less often than Batch 12's", () => {
  assert.equal(TASKS.length, 30);
  const now = TASKS.map(([title, notes]) => suggestAgent(title, notes, AGENTS));
  // Each guess as the table says, so the table and its counts can't drift.
  assert.deepEqual(
    TASKS.map(([title], i) => [title, now[i]]),
    TASKS.map(([title, , , , after]) => [title, after]),
  );
  assert.deepEqual(counts(TASKS.map((row) => row[3])), { right: 23, wrong: 3, none: 4 }, "Batch 12's guesses");
  assert.deepEqual(counts(now), { right: 25, wrong: 1, none: 4 }, "the guesses now");
});

test("a word in common is a whole word, never the start of one", () => {
  // "plants" isn't "plans", and "package" isn't "packing".
  assert.equal(suggestAgent("Water the plants", "", WINDOWS), null, "L-3, with the agents it was seen with");
  assert.equal(suggestAgent("Send the package", "", [...AGENTS, { name: "mover", label: "Mover", about: "Moves house: packing, boxes and vans." }]), null);
  // The plain endings still come off: "drafts", "drafting" and "draft" are one word.
  assert.equal(suggestAgent("Drafting intros", "", AGENTS), "writer");
  // An agent's name counts, and a name in -er gives what it does: "Researcher" gives "research", "Writer" gives "write".
  assert.equal(suggestAgent("Research heat pumps", "", AGENTS), "researcher");
  assert.equal(suggestAgent("Write the abstract", "", AGENTS), "writer");
});

test("one long word from the title, or two weaker ones, and a clear lead over the next agent", () => {
  assert.equal(suggestAgent("Gather the taxes", "", AGENTS), "money-helper", "one long word (as typed) is enough");
  assert.equal(suggestAgent("Sort this out", "Move more into savings.", AGENTS), null, "one from the notes isn't");
  assert.equal(suggestAgent("Sort this out", "Move more into savings before the taxes.", AGENTS), "money-helper", "two from the notes are");
  assert.equal(suggestAgent("Plan the week", "", AGENTS), null, "one short word isn't");
  assert.equal(suggestAgent("Plan the gym days", "", AGENTS), "trainer", "two short words are");
  // Writer has "blog" and "post", Trainer "training" and "block": Trainer leads, but not by three times.
  assert.equal(suggestAgent("Blog post about my training block", "", AGENTS), null);
  assert.equal(suggestAgent("Blog post: a draft intro about my training block", "", AGENTS), null, "3 to 2: no guess");
  assert.equal(suggestAgent("Draft and edit the blog intro on my training", "", AGENTS), "writer", "3 to 1: three times the next agent");
});

test("with no strong match, Start names plain Claude, and Suggested agent shows no guess", (t) => {
  const { store } = scratchStore(t);
  const plants = store.addTask(window, { title: "Water the plants" });
  assert.deepEqual([startWith(plants, WINDOWS), wordGuess(plants, WINDOWS)], [PLAIN_CLAUDE, null]);
  const intro = store.addTask(window, { title: "Draft the blog intro" });
  assert.deepEqual([startWith(intro, WINDOWS), wordGuess(intro, WINDOWS)], ["writer", "writer"]);
});

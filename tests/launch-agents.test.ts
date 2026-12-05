// The agents Start can start, and which one the Start button names: the
// agent the task is handed to, else its suggested agent, else for a task
// you typed yourself a match of its words against what each agent file
// says the agent is for (no model call), else plain Claude. Agent files are
// written in throwaway folders: the real ~/.claude/agents is never read.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentsFolder, listAgents, PLAIN_CLAUDE, startWith, suggestAgent, wordGuess, type AgentChoice } from "../src/launch/agents.ts";
import { AGENT_FILES } from "./helpers/launch-standins.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { asSession, ownSession, scratchStore, window } from "./helpers/store-setup.ts";

function agentFolder(t: test.TestContext, files: Record<string, string> = AGENT_FILES): string {
  const folder = join(scratchFolder(t), "agents");
  mkdirSync(folder);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  return folder;
}

test("the list is plain Claude first, then each agent file by name, with what it says it is for", (t) => {
  const folder = agentFolder(t, {
    ...AGENT_FILES,
    "notes.txt": "not an agent",
    "claude.md": "---\nname: claude\ndescription: Would pass for plain Claude.\n---\n",
    "bad name.md": "---\ndescription: A name the store wouldn't take.\n---\n",
    "Researcher.md": "---\ndescription: 'Finds sources and sums them up.'\n---\n",
  });
  const agents = listAgents(folder);
  assert.deepEqual(
    agents.map((a) => [a.name, a.label]),
    [
      ["claude", "Claude"],
      ["money-helper", "Money helper"],
      ["Researcher", "Researcher"],
      ["trainer", "Trainer"],
      ["writer", "Writer"],
    ],
  );
  assert.equal(agents[0]!.about, "");
  assert.equal(agents.find((a) => a.name === "money-helper")!.about, "Money helper: budgets, savings, retirement accounts, rebalancing and taxes.");
  assert.equal(agents.find((a) => a.name === "Researcher")!.about, "Finds sources and sums them up.");
});

test("with no folder of agent files, or none set under the test runner, the list is plain Claude only", (t) => {
  const plain = [{ name: PLAIN_CLAUDE, label: "Claude", about: "" }];
  assert.deepEqual(listAgents(join(scratchFolder(t), "not-there")), plain);
  assert.deepEqual(listAgents(null), plain);
  assert.equal(agentsFolder({}), null, "a test never reads the real agent files by forgetting to set the folder");
  assert.equal(agentsFolder({ TASKS_AGENTS_DIR: "/some/folder" }), "/some/folder");
});

const AGENTS: AgentChoice[] = listAgents(null).concat(
  Object.values(AGENT_FILES).map((text) => {
    const name = /name: (\S+)/.exec(text)![1]!;
    const about = /description: >\n((?:  .*\n)+)/.exec(text)?.[1]!.replace(/\s+/g, " ").trim() ?? /description: (.*)/.exec(text)![1]!;
    return { name, label: name, about };
  }),
);

test("the word match suggests the agent whose description shares the task's words", () => {
  assert.equal(suggestAgent("Draft the blog intro", "", AGENTS), "writer");
  assert.equal(suggestAgent("Edit the newsletter", "", AGENTS), "writer");
  assert.equal(suggestAgent("Plan the next training block", "", AGENTS), "trainer");
  assert.equal(suggestAgent("Rebalance the retirement savings", "", AGENTS), "money-helper");
  assert.equal(suggestAgent("Look into this", "Rebalance the retirement savings before the year ends.", AGENTS), "money-helper", "notes count too");
});

test("a weak match, or a tie, suggests nobody", () => {
  assert.equal(suggestAgent("Call the plumber", "", AGENTS), null, "no word in common");
  assert.equal(suggestAgent("Post the package", "", AGENTS), null, "one short word in common is too weak");
  assert.equal(suggestAgent("Look into this", "blog", AGENTS), null, "a short word in the notes is weaker still");
  assert.equal(suggestAgent("Blog post about training", "", AGENTS), null, "a tie between two agents");
  assert.equal(suggestAgent("Draft the blog intro", "", listAgents(null)), null, "plain Claude alone");
});

test("Start names who has the task, else its suggested agent, else the match for a task you typed, else plain Claude", (t) => {
  const { store } = scratchStore(t);
  const typed = store.addTask(window, { title: "Draft the blog intro" });
  assert.equal(startWith(typed, AGENTS), "writer", "a task you typed gets the match");
  const weak = store.addTask(window, { title: "Call the plumber" });
  assert.equal(startWith(weak, AGENTS), PLAIN_CLAUDE, "no match: plain Claude");
  const suggested = store.updateTask(window, typed.id, { suggestedAgent: "trainer" });
  assert.equal(startWith(suggested, AGENTS), "trainer", "a suggested agent comes before the match");
  const handed = store.updateTask(window, typed.id, { who: "money-helper" });
  assert.equal(startWith(handed, AGENTS), "money-helper", "who has it comes first");

  // A task an agent made gets no match: only its own suggestion, or plain Claude.
  const byAgent = store.addTask(ownSession, { title: "Draft the blog intro" });
  assert.equal(startWith(byAgent, AGENTS), PLAIN_CLAUDE);
  const host = store.addTask(window, { title: "Anything" });
  const session = store.startSession(window, host.id, "writer").session;
  const bySession = store.addTask(asSession(session), { title: "Draft the blog intro", suggestedAgent: "writer" });
  assert.equal(startWith(bySession, AGENTS), "writer");
});

test("after a session stopped before it was done, Start names that agent: after a suggested agent, before the guess, and only if this Mac has it (Batch 15)", (t) => {
  const { store } = scratchStore(t);
  // No word match: plain Claude before, the agent that stopped now.
  const plain = store.addTask(window, { title: "Call the plumber" });
  assert.equal(startWith(plain, AGENTS, "trainer"), "trainer");
  assert.equal(startWith(plain, AGENTS, "Trainer"), "trainer", "whatever its capitals");
  // A word match: the agent that stopped comes first, and Suggested agent shows no guess Start doesn't offer.
  const typed = store.addTask(window, { title: "Draft the blog intro" });
  assert.deepEqual([startWith(typed, AGENTS, "trainer"), wordGuess(typed, AGENTS, "trainer")], ["trainer", null]);
  assert.deepEqual([startWith(typed, AGENTS, null), wordGuess(typed, AGENTS, null)], ["writer", "writer"], "no session stopped: the guess, as before");
  assert.deepEqual([startWith(typed, AGENTS, "Writer"), wordGuess(typed, AGENTS, "Writer")], ["writer", "writer"], "the agent that stopped is the guess: the guess still shows (review R-2)");
  // An agent this Mac doesn't have isn't offered: the guess, or plain Claude, as before.
  assert.deepEqual([startWith(typed, AGENTS, "ghostwriter"), wordGuess(typed, AGENTS, "ghostwriter")], ["writer", "writer"]);
  assert.equal(startWith(plain, AGENTS, "ghostwriter"), PLAIN_CLAUDE);
  // A suggested agent still wins, and who has it before that.
  const suggested = store.updateTask(window, typed.id, { suggestedAgent: "money-helper" });
  assert.equal(startWith(suggested, AGENTS, "trainer"), "money-helper");
  const handed = store.updateTask(window, typed.id, { who: "writer" });
  assert.equal(startWith(handed, AGENTS, "trainer"), "writer");
});

// One name per agent (Batch 7, the fresh reader's R-2 and R-5), past what
// tests/review-fresh-reader.test.ts holds:
// - the connector and the tasks command take only agents this Mac has, in any
//   capitals, kept by the agent's own name; plain Claude always. In every kind
//   of session, a guarded one included, and refusing every other name when
//   the agent files can't be read;
// - Start's list holds each agent once, and a name kept in other capitals
//   starts that agent, from the window and from `tasks start-handoffs`;
// - new trail lines name the agent the way the window does, and a hand-off's
//   line says its day with no time.
// Throwaway data folders, agent files written for the test, stand-ins for rex
// and claude.

import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { agentsFolder, listAgents, readAgents, startWith } from "../src/launch/agents.ts";
import { connectorConfig } from "../src/launch/message.ts";
import { shortDay } from "../src/store/repeat.ts";
import { today, type Actor } from "../src/store/index.ts";
import { storeIn, tasks, assertFailsPlainly } from "./helpers/cli-run.ts";
import { setHandoffTimeBehindTheStore } from "./helpers/cli-database.ts";
import { connect, openTestStore, snapshot, YOU } from "./helpers/connector-client.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { scratchStore } from "./helpers/store-setup.ts";
import { eventually } from "./helpers/window.ts";

/** The heartbeat starting a hand-off: nobody watches that session, so it has the guard. */
const HEARTBEAT: Actor = { kind: "app", why: "its hand-off was due" };

/** A folder of agent files, as `files` says. */
function agentFiles(t: Parameters<typeof scratchFolder>[0], files: Record<string, string>): string {
  const folder = join(scratchFolder(t), "agents");
  mkdirSync(folder);
  for (const [file, name] of Object.entries(files)) writeFileSync(join(folder, file), `---\nname: ${name}\ndescription: Does ${name}'s work.\n---\n`);
  return folder;
}

test("the connector keeps an agent by its own name, whatever capitals it is given in, and refuses a name this Mac has no agent for", async (t) => {
  const data = scratchFolder(t);
  const store = openTestStore(t, data);
  const agents = agentFiles(t, { "writer.md": "writer", "trainer.md": "trainer" });
  const c = await connect(t, data, { TASKS_AGENTS_DIR: agents });

  // In any capitals, it is the agent, kept as its file names it.
  assert.equal((await c.call("add_task", { title: "Draft a post", suggested_agent: "WRITER" })).data.suggestedAgent, "writer");
  assert.equal((await c.call("add_task", { title: "Plan the week", who: "Trainer" })).data.who, "trainer");
  assert.equal((await c.call("change_task", { id: 1, who: "Writer" })).data.who, "writer");
  const handed = await c.call("hand_off", { id: 2, agent: "TRAINER", at: "2026-12-01T09:00" });
  assert.equal(handed.data.who, "trainer");
  assert.match(handed.text, /^Handed T-2 to trainer, to start at 2026-12-01T\d{2}:00:00\.000Z\./, "agents still get the time");
  // Plain Claude is always there.
  assert.equal((await c.call("change_task", { id: 1, suggested_agent: "Claude" })).data.suggestedAgent, "claude");

  // A name the Mac has no agent for: refused in one plain line that names the ones it has, and nothing changes.
  const before = snapshot(store);
  const names = /^This Mac has no agent called "wrtier"\. Use one it has: claude, trainer, writer\.$/;
  for (const [tool, args] of [
    ["hand_off", { id: 1, agent: "wrtier" }],
    ["change_task", { id: 1, who: "wrtier" }],
    ["change_task", { id: 1, suggested_agent: "wrtier" }],
    ["add_task", { title: "Sneaked in", who: "wrtier" }],
    ["add_task", { title: "Sneaked in", suggested_agent: "wrtier" }],
  ] as const) {
    const refused = await c.call(tool, args);
    assert.equal(refused.isError, true, `${tool} ${JSON.stringify(args)}: ${refused.text}`);
    assert.match(refused.text, names);
  }
  // What isn't a name at all is refused in the store's own words, as before.
  assert.match((await c.call("change_task", { id: 1, who: "the writer" })).text, /isn't an agent's name/);
  assert.match((await c.call("change_task", { id: 1, who: "You" })).text, /would read as you/);
  assert.equal(snapshot(store), before, "nothing changed");
  // Clearing needs no agent.
  assert.equal((await c.call("change_task", { id: 1, who: null, suggested_agent: null })).data.who, null);
  await c.close();
});

test("with no agent files, or files it can't read, the connector takes plain Claude and nothing else", async (t) => {
  const data = scratchFolder(t);
  openTestStore(t, data).addTask(YOU, { title: "Draft a post" });

  const none = await connect(t, data, { TASKS_AGENTS_DIR: "" });
  assert.match((await none.call("hand_off", { id: 1, agent: "writer" })).text, /^This Mac has no agent called "writer"\. Use one it has: claude\.$/);
  assert.equal((await none.call("change_task", { id: 1, suggested_agent: "claude" })).isError, false);
  await none.close();

  // A folder that is there but can't be read: no name is taken on trust.
  const locked = agentFiles(t, { "writer.md": "writer" });
  chmodSync(locked, 0o000);
  try {
    const c = await connect(t, data, { TASKS_AGENTS_DIR: locked });
    const refused = await c.call("hand_off", { id: 1, agent: "writer" });
    assert.equal(refused.isError, true, refused.text);
    assert.equal(refused.text, `The agents on this Mac couldn't be read, so only "claude" can be named now.`);
    assert.equal((await c.call("hand_off", { id: 1, agent: "claude" })).isError, false);
    await c.close();
    assert.equal(readAgents(locked), null, "can't be read");
    assert.deepEqual(listAgents(locked).map((a) => a.name), ["claude"], "Start offers plain Claude only");
  } finally {
    // Before the test ends, so its folder can be removed.
    chmodSync(locked, 0o755);
  }
});

test("a guarded session's connector checks names against the same agents, and is given them by the session's launcher", async (t) => {
  const data = scratchFolder(t);
  const store = openTestStore(t, data);
  store.addTask(YOU, { title: "Summarise new email" });
  const { token } = store.startSession(HEARTBEAT, 1, "claude");
  const agents = agentFiles(t, { "writer.md": "writer" });
  const c = await connect(t, data, { TASKS_SESSION_TOKEN: token, TASKS_AGENTS_DIR: agents });
  assert.equal((await c.call("change_task", { id: 1, suggested_agent: "Writer" })).data.suggestedAgent, "writer");
  assert.match((await c.call("add_task", { title: "Reply to Ana", suggested_agent: "wrtier" })).text, /^This Mac has no agent called "wrtier"\./);
  const added = await c.call("add_task", { title: "Reply to Ana", suggested_agent: "writer" });
  assert.equal(added.data.suggestedAgent, "writer");
  await c.close();

  // The launcher tells each session's connector which agent files it read: "" for none.
  const env = (folder?: string | null) => JSON.parse(connectorConfig("/node", "/connector.cjs", "/data", folder)).mcpServers.tasks.env;
  assert.equal(env("/agents").TASKS_AGENTS_DIR, "/agents");
  assert.equal(env(null).TASKS_AGENTS_DIR, "");
  assert.equal(env(undefined).TASKS_AGENTS_DIR, undefined);
  assert.equal(agentsFolder({ TASKS_AGENTS_DIR: "" }), null, "set but empty: no agent files");
});

test("the tasks command's --suggest takes an agent this Mac has, in any capitals, and refuses one it doesn't, plainly", (t) => {
  const dir = scratchFolder(t);
  const agents = agentFiles(t, { "writer.md": "writer" });
  const env = { TASKS_AGENTS_DIR: agents };
  const added = tasks(dir, ["add", "Draft", "a", "post", "--suggest", "Writer", "--json"], env);
  assert.equal(added.code, 0, added.err);
  assert.equal(JSON.parse(added.out).suggestedAgent, "writer");
  assertFailsPlainly(tasks(dir, ["add", "x", "--suggest", "wrtier"], env), /^This Mac has no agent called "wrtier"\. Use one it has: claude, writer\.\n$/);
  assertFailsPlainly(tasks(dir, ["add", "x", "--suggest", "the writer"], env), /isn't an agent's name/);
  assert.equal(storeIn(t, dir).listTasks(YOU, {}).length, 1, "nothing added by a refused one");
});

test("Start's list holds each agent once, and a name kept in other capitals is that agent", (t) => {
  // Two files for one agent, in other capitals: one agent.
  const twice = agentFiles(t, { "writer.md": "writer", "Writer-copy.md": "Writer", "trainer.md": "trainer" });
  assert.deepEqual(listAgents(twice).map((a) => a.label), ["Claude", "Trainer", "Writer"]);
  const agents = listAgents(agentFiles(t, { "writer.md": "writer", "trainer.md": "trainer" }));
  const { store } = scratchStore(t);
  const kept = store.addTask(YOU, { title: "Fix the gate", who: "Writer" });
  assert.equal(startWith(kept, agents), "writer");
  const suggested = store.addTask(YOU, { title: "Fix the fence", suggestedAgent: "TRAINER" });
  assert.equal(startWith(suggested, agents), "trainer");
  const unknown = store.addTask(YOU, { title: "Fix the shed", who: "wrtier" });
  assert.equal(startWith(unknown, agents), "wrtier", "a name the Mac lacks is kept as it is");
});

test("a hand-off kept as \"Writer\" is started as the writer by start-handoffs", async (t) => {
  const stand = standIns(t);
  const dir = scratchFolder(t);
  stand.claudeMode("exit");
  const env = { ...stand.handoffEnv(dir), PATH: "/usr/bin:/bin" };
  const store = storeIn(t, dir);
  const task = store.addTask(YOU, { title: "Draft the newsletter" });
  // Kept before the fix in the capitals the window shows.
  store.handOff(YOU, task.id, "Writer", new Date(Date.now() + 60_000));
  setHandoffTimeBehindTheStore(store.file, task.id, new Date(Date.now() - 1_000));

  const ran = tasks(dir, ["start-handoffs"], env);
  assert.equal(ran.code, 0, ran.err);
  assert.equal(ran.out, `Started Writer on ${task.ref} in Rex: Draft the newsletter\n`);
  const [session] = store.sessions(YOU, { taskId: task.id });
  assert.equal(session!.agent, "writer");
  await eventually(() => stand.claudeCalls().length === 1, 10_000, "claude to be started");
  const call = stand.claudeCalls()[0]!;
  assert.equal(call.args[call.args.indexOf("--agent") + 1], "writer");
  // Its connector, in a guarded session, is given the same agent files.
  const config = JSON.parse(call.args[call.args.indexOf("--mcp-config") + 1]!);
  assert.equal(config.mcpServers.tasks.env.TASKS_AGENTS_DIR, stand.agents);
  assert.ok(call.args.includes("--settings"), "nobody watched it, so it had the guard");

});

test("new trail lines name the agent as the window does, a hand-off says its day and no time, and other capitals are no change", (t) => {
  const { store, clock } = scratchStore(t);
  const task = store.addTask(YOU, { title: "Draft the newsletter" });
  const line = () => store.trail(YOU, task.id).at(-1)!.text;
  store.updateTask(YOU, task.id, { suggestedAgent: "financial-advisor" });
  assert.equal(line(), "Suggested Financial advisor for it.");
  store.updateTask(YOU, task.id, { who: "writer" });
  assert.equal(line(), "Set Who to Writer.");

  // The same agent in other capitals changes nothing, and adds no line.
  const lines = store.trail(YOU, task.id).length;
  store.updateTask(YOU, task.id, { who: "Writer", suggestedAgent: "FINANCIAL-ADVISOR" });
  assert.equal(store.trail(YOU, task.id).length, lines);
  assert.equal(store.getTask(YOU, task.id).who, "writer");

  const start = new Date(clock().getTime() + 3 * 86_400_000);
  start.setHours(9, 0, 0, 0);
  store.handOff(YOU, task.id, "writer", start);
  assert.equal(line(), `Handed to Writer, to start ${shortDay(today(start), today(clock()))}.`);
  assert.doesNotMatch(line(), /\d{1,2}:\d{2}/);
  assert.equal(store.getTask(YOU, task.id).handoffAt, start.toISOString(), "the task keeps the time, for agents");
  store.updateTask(YOU, task.id, { who: "trainer" });
  assert.equal(line(), "Changed Who from Writer to Trainer. Called off the hand-off to Writer.");
  store.handOff(YOU, task.id, "claude");
  assert.equal(line(), "Handed to Claude, to start now.");
  const { session } = store.startSession(YOU, task.id, "claude");
  assert.equal(line(), `Started Claude on it in session ${session.ref}, from the window.`);
  store.endSession(YOU, session.id);
  assert.equal(line(), `Session ${session.ref} (Claude) ended before ${task.ref} was done, so it is back with you.`);
  // And the list finds an agent's tasks whatever the capitals asked for.
  store.updateTask(YOU, task.id, { who: "writer" });
  assert.deepEqual(store.listTasks(YOU, { who: "WRITER" }).map((x) => x.ref), [task.ref]);
});

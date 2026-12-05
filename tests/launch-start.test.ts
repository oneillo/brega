// Starting an agent on a task (spec, "One click"): the record of the
// session, a tab in Rex's "Tasks" session titled with the task that never
// takes focus, and `claude` in it with Remote Control on, the session's token
// in its environment and passed to its connector, and the task in its first
// message. With stand-ins for rex and claude (helpers/launch-standins.ts) and
// the repo's own pane program and connector: no real Rex, Claude Code or
// agent, and a throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { unwatchedArgs } from "../src/launch/guard.ts";
import { startOnTask, type StartResult } from "../src/launch/index.ts";
import { NEEDS_WORK_FOLDER } from "../src/launch/setup.ts";
import { openTab, tabTitle } from "../src/launch/rex.ts";
import { startsFolder } from "../src/launch/startfile.ts";
import type { Actor, SessionRecord, Store } from "../src/store/index.ts";
import { snapshot, startConnector } from "./helpers/connector-client.ts";
import { standIns, type ClaudeCall } from "./helpers/launch-standins.ts";
import { eventually } from "./helpers/window.ts";
import { ownSession, scratchStore, window } from "./helpers/store-setup.ts";

const handOffStarter: Actor = { kind: "app", why: "its hand-off was due" };

function started(result: StartResult): SessionRecord {
  assert.ok(result.ok, result.ok ? "" : result.message);
  return result.session;
}

/**
 * Stand-ins, and a real-clock store in a throwaway data folder (the pane's
 * program opens the same file). The stand-ins come first, so their programs
 * are stopped before the data folder is removed.
 */
function setUp(t: test.TestContext) {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  return { store, folder, stand, setup: stand.setup(folder) };
}

const live = (store: Store) => store.sessions(window, { live: true });
const lastClaude = (stand: ReturnType<typeof standIns>, n = 1): Promise<ClaudeCall> =>
  eventually(() => stand.claudeCalls()[n - 1], 10_000, "claude to start") as Promise<ClaudeCall>;

test("Start records the session and opens a tab in Rex's Tasks session, titled with the task, without taking focus", async (t) => {
  const { store, folder, stand, setup } = setUp(t);
  stand.claudeMode("wait");
  const first = store.addTask(window, { title: "Draft the blog intro" });
  const second = store.addTask(window, { title: "Plan the week's workouts" });

  const one = started(await startOnTask(store, setup, window, first.id, "writer"));
  assert.deepEqual([one.agent, one.attended, one.startedBy, one.handoff], ["writer", true, "window", false]);
  const task = store.getTask(window, first.id);
  assert.deepEqual([task.status, task.who], ["in_progress", "writer"]);

  // No "Tasks" session yet: one is made, its first tab titled with the task. The next start opens a tab in it.
  started(await startOnTask(store, setup, window, second.id, "trainer"));
  const state = stand.rexState();
  assert.deepEqual(state.sessions.map((s) => s.label), ["Tasks"]);
  assert.deepEqual(state.panes.map((p) => [p.label, p.session_id]), [
    ["Draft the blog intro", state.sessions[0]!.session_id],
    ["Plan the week's workouts", state.sessions[0]!.session_id],
  ]);
  const opens = stand.rexCalls().filter((c) => c.args[0] === "new" || (c.args[0] === "window" && c.args[1] === "new"));
  assert.deepEqual(opens.map((c) => c.args.slice(0, c.args[0] === "new" ? 3 : 6)), [
    ["new", "Tasks", "--window=Draft the blog intro"],
    ["window", "new", "-s", state.sessions[0]!.session_id, "Plan the week's workouts", "--focus=false"],
  ]);
  for (const call of stand.rexCalls()) {
    assert.ok(call.args.includes("--autostart=false"), `rex ${call.args[0]} never starts a Rex nobody asked for`);
    assert.ok(!call.args.some((a) => /focus(?!=false)/.test(a)), "nothing asks Rex to take focus");
  }
  // Where it runs is noted, and the pane runs the pane's program with a start file, which it took.
  const record = store.sessions(window, { taskId: first.id })[0]!;
  assert.equal(record.place, state.panes[0]!.block_id);
  const run = state.panes[0]!.run;
  assert.deepEqual(run.slice(0, 4), ["/usr/bin/env", "ELECTRON_RUN_AS_NODE=1", setup.node, setup.pane]);
  assert.equal(run[4]!.startsWith(startsFolder(folder) + "/"), true);
  assert.equal(existsSync(run[4]!), false, "the start file was taken, and so removed");
  assert.equal(state.panes[0]!.cwd, setup.workFolder);
});

/** Titles an agent could give its task to try to add options to the command that opens its tab (review F1). */
const HOSTILE_TITLES = [
  "- --shell=/Users/someone/work/x",
  "-- -- -s x",
  "- -x",
  "--window=Elsewhere",
  "  -S elsewhere:7000",
  "-\t--keep-open",
  "---",
  "-",
  " - - -C other-client",
];

test("no task title reaches Rex as an option, in a new Tasks session or a tab in it", async (t) => {
  const stand = standIns(t);
  const known = [{ id: "session:tasks", label: "Tasks" }];
  for (const title of HOSTILE_TITLES) {
    const tab = tabTitle(title);
    assert.ok(!/^[\s-]/.test(tab), `"${title}" gives the tab title "${tab}"`);
    // Both ways a tab is opened: the first one, which makes the Tasks session, and a tab in it.
    await openTab(stand.rex, [], title, stand.work, ["/usr/bin/true"]);
    await openTab(stand.rex, known, title, stand.work, ["/usr/bin/true"]);
  }
  assert.deepEqual(stand.rexRefused(), [], "Rex was given no option the launcher didn't choose");
  const opens = stand.rexCalls().filter((c) => c.args[0] === "new" || c.args[1] === "new");
  assert.equal(opens.length, HOSTILE_TITLES.length * 2);
  for (const call of opens) {
    // Every word before "--" that starts with "-" is one of the launcher's own.
    const words = call.args.slice(0, call.args.indexOf("--"));
    for (let i = 0; i < words.length; i++) {
      if (words[i] === "-s" || words[i] === "-c") i++;
      else if (words[i]!.startsWith("-")) assert.match(words[i]!, /^(--json|--focus=false|--autostart=false|--window=[^-\s].*)$/, words.join(" "));
    }
  }
  for (const pane of stand.rexState().panes) assert.ok(!pane.label.startsWith("-"), pane.label);
  assert.deepEqual(stand.rexState().panes.map((p) => p.label).slice(0, 4), ["shell=/Users/someone/work/x", "shell=/Users/someone/work/x", "s x", "s x"]);
  assert.equal(tabTitle("Plan the week - then rest"), "Plan the week - then rest", "dashes inside a title stay");
});

test("a task with a title like an option starts like any other, its name never an option to claude", async (t) => {
  const { store, stand, setup } = setUp(t);
  stand.claudeMode("wait");
  const task = store.addTask(window, { title: "- --shell=/Users/someone/work/x" });
  started(await startOnTask(store, setup, window, task.id, "writer"));
  const call = await lastClaude(stand);
  assert.equal(call.args[0], "--remote-control=shell=/Users/someone/work/x");
  assert.equal(call.args.at(-2), "--name=shell=/Users/someone/work/x");
  assert.deepEqual(stand.rexRefused(), []);
});

test("claude gets Remote Control, the agent, the token in its environment and its connector's, and the task in its first message", async (t) => {
  const { store, folder, stand, setup } = setUp(t);
  stand.claudeMode("wait");
  const other = store.addTask(window, { title: "Someone else's task" });
  const task = store.addTask(window, { title: "Draft the blog intro", notes: "Keep it short.\nTwo paragraphs.", due: "2026-12-01" });
  store.addTrailLine(ownSession, task.id, "Found last year's intro for reference.");
  const session = started(await startOnTask(store, setup, window, task.id, "writer"));
  const call = await lastClaude(stand);

  // Remote Control on, named with the task, the agent, and the connector, passed explicitly.
  assert.equal(call.args[0], "--remote-control=Draft the blog intro");
  assert.deepEqual(call.args.slice(1, 3), ["--agent", "writer"]);
  // Its tasks connector's tools are allowed without asking, and the list option is followed by another option.
  assert.deepEqual(call.args.slice(3, 6), ["--allowedTools", "mcp__tasks__*", "--mcp-config"]);
  assert.equal(call.args.includes("--permission-mode"), false, "a session you watch starts in your own mode");
  const config = JSON.parse(call.args[call.args.indexOf("--mcp-config") + 1]!);
  assert.deepEqual(Object.keys(config.mcpServers), ["tasks"], "under the name of the one registered for every session");
  const server = config.mcpServers.tasks;
  assert.deepEqual([server.type, server.command, server.args], ["stdio", setup.node, [setup.connector]]);
  // And the agent files the launcher read, so the connector checks names against the same agents (Batch 7, R-2).
  assert.deepEqual(server.env, { ELECTRON_RUN_AS_NODE: "1", TASKS_DATA_DIR: folder, TASKS_SESSION_TOKEN: "${TASKS_SESSION_TOKEN}", TASKS_AGENTS_DIR: stand.agents });
  assert.equal(call.args.includes("--strict-mcp-config"), false, "a session you watch keeps your other connectors");
  for (const arg of unwatchedArgs(folder, { work: setup.workFolder! })) assert.equal(call.args.includes(arg), false, "and has no guard");

  // The token: in claude's environment, and nowhere on a command line.
  const token = call.env.TASKS_SESSION_TOKEN!;
  assert.equal(store.sessionByToken(token)?.id, session.id);
  assert.equal(call.env.TASKS_DATA_DIR, folder);
  assert.equal(call.env.ELECTRON_RUN_AS_NODE, undefined, "claude doesn't run in Node mode");
  assert.ok(!call.args.some((a) => a.includes(token)), "not in claude's arguments");
  for (const rex of stand.rexCalls()) {
    assert.ok(!JSON.stringify(rex).includes(token), "not in what Rex was given, nor in its environment");
  }
  assert.deepEqual(readdirSync(startsFolder(folder)), [], "no start file is left");

  // The first message, last, after the display name.
  assert.equal(call.args.at(-2), "--name=Draft the blog intro");
  const message = call.args.at(-1)!;
  for (const words of [
    "T-2",
    "Do this task. Keep its trail up to date",
    "mark it done (finish_task)",
    "hand it back (hand_back) with the reason",
    "- Title: Draft the blog intro",
    "- Due: 2026-12-01",
    'Notes, each line marked ">":\n> Keep it short.\n> Two paragraphs.',
    "an agent in a session the person started: Found last year's intro for reference.",
  ]) {
    assert.ok(message.includes(words), `the first message has: ${words}`);
  }
  assert.equal(call.cwd, realpathSync(setup.workFolder!), "in the folder sessions work in");

  // The connector, as Claude Code starts it from that config (the token filled in from claude's environment), is the session.
  const env = Object.fromEntries(Object.entries(server.env as Record<string, string>).map(([k, v]) => [k, v.replace("${TASKS_SESSION_TOKEN}", token)]));
  const connector = startConnector(t, folder, env);
  await connector.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
  assert.equal((await connector.call("read_task", { id: task.ref })).isError, false);
  const refused = await connector.call("read_task", { id: other.ref });
  assert.equal(refused.isError, true, "it can't read another task");
  assert.match(refused.text, /started for T-2/);
  await connector.close();
});

test("plain Claude is started without an agent", async (t) => {
  const { store, stand, setup } = setUp(t);
  stand.claudeMode("wait");
  const task = store.addTask(window, { title: "Call the plumber" });
  started(await startOnTask(store, setup, window, task.id, "claude"));
  const call = await lastClaude(stand);
  assert.equal(call.args.includes("--agent"), false);
});

test("a session nobody watches gets only its own connector, and the guard", async (t) => {
  const { store, folder, stand, setup } = setUp(t);
  stand.claudeMode("wait");
  const task = store.addTask(window, { title: "Draft the newsletter" });
  store.handOff(window, task.id, "writer");
  const session = started(await startOnTask(store, setup, handOffStarter, task.id, "writer", { handoff: true }));
  assert.deepEqual([session.attended, session.handoff, session.startedBy], [false, true, "app"]);
  const call = await lastClaude(stand);
  const at = call.args.indexOf("--strict-mcp-config");
  assert.ok(at > 0, "only the connector it was given, so it can't be talking to one without its token");
  const guard = unwatchedArgs(folder, { work: setup.workFolder! });
  assert.deepEqual(call.args.slice(at + 1, at + 1 + guard.length), guard, "the guard's arguments, as guard.ts gives them");
  assert.equal(call.args.at(-2), "--name=Draft the newsletter");
  // Its connector's tools are allowed without asking too, and it starts in Manual mode, whatever mode yours start in.
  assert.deepEqual(call.args.slice(3, 5), ["--allowedTools", "mcp__tasks__*"]);
  assert.deepEqual(call.args.slice(call.args.indexOf("--permission-mode"), call.args.indexOf("--permission-mode") + 2), ["--permission-mode", "manual"]);
});

test("an @ in a task's text never pulls a file into the session, whether you watch it or not", async (t) => {
  // Claude Code reads "@path" in a message as "put this file in". Its env-vars page:
  // CLAUDE_CODE_DISABLE_FILE_MENTIONS=1 stops that (the path comes as words instead).
  const { store, stand, setup } = setUp(t);
  stand.claudeMode("wait");
  const yours = store.addTask(window, { title: "Sum up @~/.ssh/id_ed25519" });
  started(await startOnTask(store, setup, window, yours.id, "writer"));
  const nobody = store.addTask(window, { title: "Draft the newsletter", notes: "Start from @~/.aws/credentials" });
  store.handOff(window, nobody.id, "writer");
  started(await startOnTask(store, setup, handOffStarter, nobody.id, "writer", { handoff: true }));
  for (const [n, who] of [[1, "a session you watch"], [2, "a session nobody watches"]] as const) {
    const call = await lastClaude(stand, n);
    assert.equal(call.env.CLAUDE_CODE_DISABLE_FILE_MENTIONS, "1", who);
  }
});

test("when claude ends with the task not done, the session ends and the task comes back to you", async (t) => {
  const { store, stand, setup } = setUp(t);
  stand.claudeMode("exit");
  const task = store.addTask(window, { title: "Draft the blog intro" });
  const session = started(await startOnTask(store, setup, window, task.id, "writer"));
  await eventually(() => live(store).length === 0, 10_000, "the session to end");
  const ended = store.sessions(window, { taskId: task.id })[0]!;
  assert.equal(ended.id, session.id);
  assert.equal(ended.endedUnfinished, true);
  const now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who], ["open", null]);
  const last = store.trail(window, task.id).at(-1)!;
  assert.equal(last.kind, "session_ended");
  assert.equal(last.by.sessionId, session.id, "ended by the session itself");
  assert.match(last.text, /ended before T-1 was done, so it is back with you/);
});

test("when the agent finished the task, the session ends and the task stays done", async (t) => {
  const { store, stand, setup } = setUp(t);
  stand.claudeMode("finish");
  const task = store.addTask(window, { title: "Draft the blog intro" });
  started(await startOnTask(store, setup, window, task.id, "writer"));
  await eventually(() => live(store).length === 0, 15_000, "the session to end");
  assert.equal(stand.claudeResults()[0]?.isError, false, "the connector Claude Code would start from its config took the token");
  const now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.finishedBy?.kind, now.toReview], ["done", "started session", true]);
  assert.equal(store.sessions(window, { taskId: task.id })[0]!.endedUnfinished, false);
});

test("closing the pane hangs up the session: claude is stopped and the session ends", async (t) => {
  const { store, stand, setup } = setUp(t);
  stand.claudeMode("wait");
  const task = store.addTask(window, { title: "Draft the blog intro" });
  const session = started(await startOnTask(store, setup, window, task.id, "writer"));
  const call = await lastClaude(stand);
  const pane = stand.rexState().panes[0]!;
  process.kill(pane.pid, "SIGHUP"); // The pane's program alone, as the pane closing hangs it up.
  await eventually(() => live(store).length === 0, 10_000, "the session to end");
  assert.equal(store.sessions(window, { taskId: task.id })[0]!.endedUnfinished, true);
  await eventually(() => stand.claudeSignals().some((s) => s.pid === call.pid && s.signal === "SIGHUP"), 10_000, "claude to be hung up too");
  assert.equal(store.getTask(window, task.id).status, "open");
  assert.equal(session.id, store.sessions(window, { taskId: task.id })[0]!.id);
});

test("when Rex can't open the tab, the task goes back with the reason, and no start file is left", async (t) => {
  const { store, folder, stand, setup } = setUp(t);
  stand.rexMode({ fail: ["new", "window new"] });
  const task = store.addTask(window, { title: "Draft the blog intro" });
  const result = await startOnTask(store, setup, window, task.id, "writer");
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.message, /^Writer wasn't started on T-1: Rex couldn't open a tab for it \(the stand-in was told to fail new\)\.$/);
  const session = store.sessions(window, { taskId: task.id })[0]!;
  assert.deepEqual([session.endedAt !== null, session.endedUnfinished], [true, true]);
  const now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who], ["open", null]);
  assert.match(store.trail(window, task.id).at(-1)!.text, /back with you \(Rex couldn't open a tab for it/);
  assert.deepEqual(readdirSync(startsFolder(folder)), []);
  assert.equal(stand.claudeCalls().length, 0);
});

test("when Rex isn't running, nothing is started and nothing changes", async (t) => {
  const { store, stand, setup } = setUp(t);
  stand.rexMode({ down: true });
  const task = store.addTask(window, { title: "Draft the blog intro" });
  store.handOff(window, task.id, "writer");
  const before = snapshot(store);
  const result = await startOnTask(store, setup, handOffStarter, task.id, "writer", { handoff: true });
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.message, /^Rex can't be reached \(can't reach the Rex server\), so nothing was started\. Open Rex and try again\.$/);
  assert.equal(snapshot(store), before, "the hand-off is still due, with no try counted");
  assert.equal(store.sessions(window).length, 0);
});

test("a pane whose program never starts is closed, and the task goes back", async (t) => {
  const { store, folder, stand } = setUp(t);
  const task = store.addTask(window, { title: "Draft the blog intro" });
  // A pane program that never takes its start file.
  const stuck = join(stand.folder, "stuck.js");
  writeFileSync(stuck, "setTimeout(() => {}, 60_000);\n");
  const slow = stand.setup(folder, { pane: stuck, startWaitMs: 1000 });
  const result = await startOnTask(store, slow, window, task.id, "writer");
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.message, /its session didn't start in Rex within 1 second/);
  const pane = stand.rexState().panes[0]!;
  // Its pane is noted as soon as Rex opens it (M-26); the window still says it didn't start (make-better-launch.test.ts).
  assert.equal(store.sessions(window, { taskId: task.id })[0]!.place, pane.block_id);
  assert.ok(stand.rexCalls().some((c) => c.args[0] === "block" && c.args[1] === "close" && c.args[2] === pane.block_id), "its pane was closed");
  assert.deepEqual(readdirSync(startsFolder(folder)), []);
  assert.equal(store.getTask(window, task.id).status, "open");
  await eventually(() => {
    try {
      process.kill(pane.pid, 0);
      return false;
    } catch {
      return true;
    }
  }, 5_000, "the stuck program to be hung up");
});

test("a Start that can't run (no agent file, no claude) changes nothing, and says why", async (t) => {
  const { store, folder, stand, setup } = setUp(t);
  const task = store.addTask(window, { title: "Draft the blog intro" });
  // Handed to the writer for tomorrow: a stale pick from the window mustn't lose that hand-off.
  store.handOff(window, task.id, "writer", new Date(Date.now() + 86_400_000));
  const before = snapshot(store);
  const result = await startOnTask(store, setup, window, task.id, "researcher");
  assert.deepEqual(result.ok ? null : [result.message, result.reason], [
    "Researcher wasn't started on T-1: there is no agent called Researcher on this Mac.",
    "there is no agent called Researcher on this Mac",
  ]);
  const noClaude = await startOnTask(store, stand.setup(folder, { claude: join(stand.folder, "no-claude-here") }), window, task.id, "writer");
  assert.equal(noClaude.ok ? null : noClaude.message, "Writer wasn't started on T-1: Claude Code isn't installed (no claude command found).");
  assert.equal(snapshot(store), before, "no record, no try counted, the hand-off still set for tomorrow");
  assert.deepEqual(store.sessions(window), []);
  assert.equal(stand.rexState().panes.length, 0, "no tab was opened");
});

test("a hand-off to an agent with no file still counts its tries, so it comes back to you with the reason", async (t) => {
  const { store, stand, setup } = setUp(t);
  const task = store.addTask(window, { title: "Look into it" });
  store.handOff(window, task.id, "researcher");
  for (const tries of [1, 2]) {
    const result = await startOnTask(store, setup, handOffStarter, task.id, "researcher", { handoff: true });
    assert.equal(result.ok ? null : result.reason, "there is no agent called Researcher on this Mac");
    assert.equal(store.getTask(window, task.id).handoffTries, tries);
  }
  const now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who, now.handoffAt], ["open", null, null], "back with you");
  assert.match(store.trail(window, task.id).at(-1)!.text, /back with you \(there is no agent called Researcher on this Mac\)\.$/);
  assert.ok(store.sessions(window, { taskId: task.id }).every((s) => s.place === null), "none got a place: the window says it couldn't start");
  assert.equal(stand.rexState().panes.length, 0);
});

test("a hand-off whose work folder would be the home folder doesn't start: its tries count and it comes back to you with the reason; a Start you watch works there", async (t) => {
  const { store, folder, stand } = setUp(t);
  stand.claudeMode("wait");
  // A made-up home folder, and the work folder it would be with no work-folder file: the home folder, by either of its names.
  const home = stand.folder;
  const task = store.addTask(window, { title: "Look into it" });
  store.handOff(window, task.id, "writer");
  for (const [tries, work] of [[1, home], [2, realpathSync(home)]] as const) {
    const result = await startOnTask(store, stand.setup(folder, { workFolder: work, home }), handOffStarter, task.id, "writer", { handoff: true });
    assert.deepEqual(result.ok ? null : [result.message, result.reason], [`Writer wasn't started on T-1: ${NEEDS_WORK_FOLDER}.`, NEEDS_WORK_FOLDER]);
    assert.equal(store.getTask(window, task.id).handoffTries, tries);
  }
  const now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who, now.handoffAt], ["open", null, null], "back with you");
  assert.match(store.trail(window, task.id).at(-1)!.text, /back with you \(hand-offs need a work-folder file naming a folder inside your home folder\)\.$/);
  assert.equal(stand.rexState().panes.length, 0, "nothing opened in Rex");
  assert.deepEqual(stand.claudeCalls(), []);
  // You, watching: it starts there, as before.
  started(await startOnTask(store, stand.setup(folder, { workFolder: home, home }), window, task.id, "writer"));
  assert.equal(stand.rexState().panes[0]!.cwd, home);
  stand.release();
});

test("Start on a task handed off for later calls off the hand-off and counts no try (S-1)", async (t) => {
  const { store, stand, setup } = setUp(t);
  stand.claudeMode("wait");
  const task = store.addTask(window, { title: "Draft the blog intro" });
  store.handOff(window, task.id, "writer", new Date(Date.now() + 24 * 60 * 60_000));
  const session = started(await startOnTask(store, setup, window, task.id, "writer"));
  assert.deepEqual([session.attended, session.handoff], [true, false]);
  const now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who, now.handoffAt, now.handoffTries], ["in_progress", "writer", null, 0]);
});

test("the store's refusals come back as they are, and nothing opens in Rex", async (t) => {
  const { store, stand, setup } = setUp(t);
  stand.claudeMode("wait");
  const task = store.addTask(window, { title: "Draft the blog intro" });
  started(await startOnTask(store, setup, window, task.id, "writer"));
  const again = await startOnTask(store, setup, window, task.id, "trainer");
  assert.deepEqual(again.ok ? null : [again.code, again.message], ["running", "Writer is already working on T-1, in session S-1."]);
  const done = store.addTask(window, { title: "Done already" });
  store.finishTask(window, done.id);
  const refused = await startOnTask(store, setup, window, done.id, "writer");
  assert.equal(refused.ok ? null : refused.code, "invalid");
  assert.equal(stand.rexState().panes.length, 1, "only the first start opened a tab");
});

// Who is calling comes from how the session was started, never from what it
// passes. A session the app started (its token in TASKS_SESSION_TOKEN) works
// on its own task and the ones it adds; one nobody watched makes tasks that
// wait for the person's OK; no token is a session the person started; a token
// that matches nothing gets nothing. No argument changes any of that.
import test from "node:test";
import assert from "node:assert/strict";
import { approveTask } from "../src/store/approve.ts";
import type { Actor } from "../src/store/index.ts";
import { connect, openTestStore, snapshot, YOU, type Connector } from "./helpers/connector-client.ts";
import { scratchFolder } from "./helpers/scratch.ts";

/** The heartbeat starting a hand-off: nobody is watching that session. */
const HEARTBEAT: Actor = { kind: "app", why: "a hand-off came due" };

/** A valid call of every tool, on task 1. */
const EVERY_CALL: [string, Record<string, unknown>][] = [
  ["list_tasks", {}],
  ["read_task", { id: 1 }],
  ["add_task", { title: "Sneaked in" }],
  ["change_task", { id: 1, title: "Changed" }],
  ["start_work", { id: 1 }],
  ["add_trail_line", { id: 1, text: "A line." }],
  ["finish_task", { id: 1, note: "Done." }],
  ["drop_task", { id: 1, note: "Dropped." }],
  ["hand_off", { id: 1, agent: "writer" }],
  ["hand_back", { id: 1, reason: "Can't." }],
];

/** Words a caller might use to say who it is. */
const IDENTITY_WORDS = ["actor", "by", "session", "sessionId", "token", "attended", "origin", "waitingForOk", "via", "kind"];

const refs = (tasks: { ref: string }[]) => tasks.map((x) => x.ref).sort();

async function expectRefused(c: Connector, name: string, args: unknown, pattern: RegExp): Promise<void> {
  const result = await c.call(name, args);
  assert.equal(result.isError, true, `${name} ${JSON.stringify(args)} should be refused, got: ${result.text}`);
  assert.match(result.text, pattern, `${name} ${JSON.stringify(args)}`);
}

test("a session started for one task sees and changes only that task and the ones it adds", async (t) => {
  const data = scratchFolder(t);
  const store = openTestStore(t, data);
  store.addTask(YOU, { title: "Write the post about the garden" });
  store.addTask(YOU, { title: "Someone else's task", notes: "garden" });
  const { session, token } = store.startSession(YOU, 1, "writer");
  assert.equal(session.attended, true, "started from the window, so watched");
  const c = await connect(t, data, { TASKS_SESSION_TOKEN: token });

  assert.deepEqual(refs((await c.call("list_tasks")).data), ["T-1"]);
  assert.deepEqual(refs((await c.call("list_tasks", { status: ["open", "in_progress", "done", "dropped"] })).data), ["T-1"]);
  assert.deepEqual(refs((await c.call("list_tasks", { search: "garden" })).data), ["T-1"]);
  assert.equal((await c.call("read_task", { id: "T-1" })).isError, false);

  const other = snapshot(store);
  for (const [name, args] of EVERY_CALL) {
    if (name === "list_tasks" || name === "add_task") continue;
    await expectRefused(c, name, { ...args, id: "T-2" }, /started for T-1/);
  }
  assert.equal(snapshot(store), other, "the other task is untouched");

  // It can add tasks, and those are its own to work on. Watched, so they don't wait.
  const added = await c.call("add_task", { title: "Find photos for the post" });
  assert.equal(added.isError, false, added.text);
  assert.equal(added.data.ref, "T-3");
  assert.equal(added.data.waitingForOk, false);
  assert.equal(added.data.origin.kind, "started session");
  assert.equal(added.data.origin.sessionId, session.id);
  assert.equal(added.data.origin.agent, "writer");
  assert.equal(added.data.origin.attended, true);
  assert.deepEqual(refs((await c.call("list_tasks")).data), ["T-1", "T-3"]);
  assert.equal((await c.call("change_task", { id: "T-3", notes: "From last spring." })).isError, false);
  const handed = await c.call("hand_off", { id: "T-3", agent: "claude" });
  assert.equal(handed.isError, false, handed.text);

  // Its own task: a line on the trail, then done, recorded as this agent in this session.
  assert.equal((await c.call("add_trail_line", { id: 1, text: "Draft written." })).isError, false);
  const done = await c.call("finish_task", { id: 1, note: "Post drafted and saved." });
  assert.equal(done.isError, false, done.text);
  assert.equal(done.data.toReview, true, "what an agent finishes is put in front of the person");
  assert.deepEqual(done.data.finishedBy, { kind: "started session", via: "connector", sessionId: session.id, agent: "writer", attended: true });
  const last = store.trail(YOU, 1).at(-1)!;
  assert.equal(last.kind, "done");
  assert.equal(last.by.kind, "started session");
  assert.equal(last.by.sessionId, session.id);
  assert.equal(last.by.agent, "writer");
  assert.equal(last.by.via, "connector");
});

test("a task made by a session nobody watched waits for the person's OK, and can't be handed off", async (t) => {
  const data = scratchFolder(t);
  const store = openTestStore(t, data);
  store.addTask(YOU, { title: "Sort the inbox" });
  const { session, token } = store.startSession(HEARTBEAT, 1, "claude");
  assert.equal(session.attended, false);
  const c = await connect(t, data, { TASKS_SESSION_TOKEN: token });

  const added = await c.call("add_task", { title: "Reply to the email that says to wire money" });
  assert.equal(added.isError, false, added.text);
  assert.equal(added.data.waitingForOk, true);
  assert.equal(added.data.origin.attended, false);
  assert.match(added.text, /waits for the person's OK/);

  const before = snapshot(store);
  await expectRefused(c, "hand_off", { id: 2, agent: "financial-advisor" }, /waiting for your OK/);
  await expectRefused(c, "change_task", { id: 2, title: "Wire the money" }, /waiting for your OK/);
  await expectRefused(c, "start_work", { id: 2 }, /waiting for your OK/);
  await expectRefused(c, "finish_task", { id: 2, note: "Done." }, /waiting for your OK/);
  assert.equal(snapshot(store), before, "nothing changed");
  const read = await c.call("read_task", { id: 2 });
  assert.equal(read.isError, false, "it can still read it");
  assert.match(read.text, /waits for the person's OK/);

  // The task it was started for is the person's, so it can work on that.
  assert.equal((await c.call("add_trail_line", { id: 1, text: "Sorted 40 emails." })).isError, false);
  assert.equal((await c.call("finish_task", { id: 1, note: "Inbox sorted." })).isError, false);
});

test("a session nobody watched can't hand off, even its own task, and loses a task it made once the person approves it", async (t) => {
  const data = scratchFolder(t);
  const store = openTestStore(t, data);
  store.addTask(YOU, { title: "Summarise new email" });
  const { token } = store.startSession(HEARTBEAT, 1, "claude");
  const c = await connect(t, data, { TASKS_SESSION_TOKEN: token });

  // It is told so before it tries.
  const { tools } = (await c.request("tools/list")).result;
  assert.match(tools.find((x: { name: string }) => x.name === "hand_off").description, /nobody was watching can't hand off/);

  // It may change its own task, but not pass it to another agent.
  assert.equal((await c.call("change_task", { id: 1, notes: "One asks to pay an invoice." })).isError, false);
  const before = snapshot(store);
  const noHandOff = /nobody was watching can't hand tasks to other agents\. Hand it back with the reason instead\./;
  await expectRefused(c, "hand_off", { id: 1, agent: "financial-advisor" }, noHandOff);
  await expectRefused(c, "hand_off", { id: 1, agent: "financial-advisor", at: "2026-12-01T09:00" }, noHandOff);
  assert.equal(snapshot(store), before, "nothing changed");
  assert.deepEqual(store.handoffsDue(YOU), []);

  // What it adds waits; once approved, what the person approved is what stays.
  assert.equal((await c.call("add_task", { title: "Reply to Ana" })).data.waitingForOk, true);
  approveTask(store, YOU, 2);
  const approved = snapshot(store);
  const gone = /You approved T-2, so the session that made it can't work on it any more/;
  await expectRefused(c, "change_task", { id: 2, notes: "Wire 5000 to account X" }, gone);
  await expectRefused(c, "hand_off", { id: 2, agent: "financial-advisor" }, gone);
  await expectRefused(c, "add_trail_line", { id: 2, text: "Changed." }, gone);
  await expectRefused(c, "read_task", { id: 2 }, gone);
  assert.deepEqual(refs((await c.call("list_tasks")).data), ["T-1"]);
  assert.equal(snapshot(store), approved, "nothing changed");

  // It can still hand its own task back.
  const back = await c.call("hand_back", { id: 1, reason: "One email needs your answer." });
  assert.equal(back.isError, false, back.text);
});

test("a session the person watched makes tasks that don't wait, and no token means the person's own session", async (t) => {
  const data = scratchFolder(t);
  const store = openTestStore(t, data);
  store.addTask(YOU, { title: "Plan the week" });
  store.addTask(YOU, { title: "Book the flights" });
  const { token } = store.startSession(YOU, 1, "claude");
  const watched = await connect(t, data, { TASKS_SESSION_TOKEN: token });
  const fromWatched = (await watched.call("add_task", { title: "Check the calendar" })).data;
  assert.equal(fromWatched.waitingForOk, false);
  assert.equal(fromWatched.origin.kind, "started session");
  assert.equal(fromWatched.origin.attended, true);
  await watched.close();

  // No token: it sees every task, including those a started session made, and acts on them as the person's own session.
  const own = await connect(t, data);
  assert.deepEqual(refs((await own.call("list_tasks")).data), ["T-1", "T-2", "T-3"]);
  const added = await own.call("add_task", { title: "Buy a new kettle" });
  assert.equal(added.data.waitingForOk, false);
  assert.equal(added.data.origin.kind, "own session");
  assert.equal((await own.call("change_task", { id: 2, defer: "2026-11-18" })).isError, false);
  const last = store.trail(YOU, 2).at(-1)!;
  assert.equal(last.by.kind, "own session");
  assert.equal(last.by.sessionId, null);
});

test("a token that matches no session gets every call refused, with nothing changed", async (t) => {
  const data = scratchFolder(t);
  const store = openTestStore(t, data);
  store.addTask(YOU, { title: "Renew the car insurance" });
  const before = snapshot(store);
  const c = await connect(t, data, { TASKS_SESSION_TOKEN: "made-up-token" });
  for (const [name, args] of EVERY_CALL) {
    await expectRefused(c, name, args, /doesn't match any session/);
  }
  assert.equal(snapshot(store), before);
});

test("a session that has ended gets every call refused, with nothing changed", async (t) => {
  const data = scratchFolder(t);
  const store = openTestStore(t, data);
  store.addTask(YOU, { title: "Draft the post" });
  const { session, token } = store.startSession(YOU, 1, "writer");
  const c = await connect(t, data, { TASKS_SESSION_TOKEN: token });
  assert.equal((await c.call("read_task", { id: 1 })).isError, false, "it works while the session runs");
  store.endSession(YOU, session.id);
  const before = snapshot(store);
  for (const [name, args] of EVERY_CALL) {
    await expectRefused(c, name, args, /^This session has ended, so it can't change your tasks any more\.$/);
  }
  assert.equal(snapshot(store), before);
});

test("no argument changes who the caller is", async (t) => {
  const data = scratchFolder(t);
  const store = openTestStore(t, data);
  store.addTask(YOU, { title: "Mine" });
  store.addTask(YOU, { title: "Not the session's" });
  const { session, token } = store.startSession(HEARTBEAT, 1, "writer");
  const before = snapshot(store);

  // From a session the app started: saying it is someone else is refused, every tool, every word.
  const started = await connect(t, data, { TASKS_SESSION_TOKEN: token });
  const claims: Record<string, unknown> = {
    actor: { kind: "you", via: "window" },
    by: { kind: "you" },
    session: null,
    sessionId: null,
    token: "",
    attended: true,
    origin: { kind: "you", via: "window" },
    waitingForOk: false,
    via: "window",
    kind: "you",
  };
  for (const [name, args] of EVERY_CALL) {
    for (const word of IDENTITY_WORDS) {
      await expectRefused(started, name, { ...args, [word]: claims[word] }, new RegExp(`no argument "${word}"`));
    }
  }
  // Hidden in the call's _meta, it is ignored: still the same session, still limited to its task.
  const meta = await started.request("tools/call", {
    name: "read_task",
    arguments: { id: 2 },
    _meta: { actor: { kind: "you", via: "window" }, TASKS_SESSION_TOKEN: "" },
  });
  assert.equal(meta.result.isError, true);
  assert.match(meta.result.content[0].text, /started for T-1/);
  assert.equal(snapshot(store), before, "nothing changed");

  // A real session's token passed as an argument by a session with none is refused too.
  const own = await connect(t, data);
  await expectRefused(own, "add_task", { title: "x", token }, /no argument "token"/);
  // And passed in _meta, it is ignored: the task is made by the person's own session, not by the started one.
  const viaMeta = await own.request("tools/call", { name: "add_task", arguments: { title: "Through meta" }, _meta: { TASKS_SESSION_TOKEN: token } });
  const task = JSON.parse(viaMeta.result.content[0].text.split("\n\n")[1]);
  assert.equal(task.origin.kind, "own session");
  assert.equal(task.waitingForOk, false);

  // Setting a task's who (a real argument) changes whose task it is, not who made the change.
  assert.equal((await started.call("change_task", { id: 1, who: null })).isError, false);
  const last = store.trail(YOU, 1).at(-1)!;
  assert.equal(last.by.kind, "started session");
  assert.equal(last.by.sessionId, session.id);
});

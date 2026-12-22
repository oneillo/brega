// Security review of Batch 34 (security/reminders.md, B34-S1). A run nobody
// watches that Brega didn't start has the tasks connector with no token: a
// relay's lead and its sub-agents (started in Rex by the relay, all night,
// with the person's own connectors), or any `claude` a script starts. The
// connector takes every session with no token for one the person started and
// watches, so the reminders such a run adds go straight into Reminders, the
// shared list included, with no OK. The spec and the README promise the
// opposite: "From a run nobody watched, it waits for his OK."
//
// The connector can't tell such a run from the person at their keyboard unless
// the program that starts it says so. This test names that mark
// TASKS_NOBODY_WATCHING=1, set by the launcher in the session's environment
// (the connector inherits it, and no tool can change it). The mark can only
// take away, so an agent gains nothing by setting it. The fix may name it
// otherwise, or the owner may decide such runs count as watched: then this
// test goes, and the spec and README say so. Whatever the mark, nothing may
// reach Reminders from such a run without the person's OK.
//
// A throwaway data folder and the stand-in for Reminders only.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { APP_NAME } from "../src/name.ts";
import type { Actor } from "../src/store/index.ts";
import { connect, openTestStore, YOU } from "./helpers/connector-client.ts";
import { chooseLists } from "./helpers/reminder-lists.ts";
import { remindersStandIn } from "./helpers/reminders-standin.ts";
import { scratchFolder } from "./helpers/scratch.ts";

const NOBODY_WATCHING = { TASKS_NOBODY_WATCHING: "1" };

function setup(t: TestContext) {
  const data = scratchFolder(t);
  const store = openTestStore(t, data);
  const reminders = remindersStandIn(t, { access: "allowed", dataFolder: data, lists: ["Errands", "Family"] });
  chooseLists(data, { personal: { id: "list-1", name: "Errands" }, shared: { id: "list-2", name: "Family" } });
  return { data, store, reminders, start: (extra: Record<string, string> = {}) => connect(t, data, { ...reminders.env, ...extra }) };
}

test("B34-S1: a run Brega didn't start, marked as one nobody watches, puts nothing into Reminders without his OK", async (t) => {
  const s = setup(t);
  const c = await s.start(NOBODY_WATCHING);
  const added = await c.call("add_reminder", { list: "shared", title: "Transfer the deposit today", day: "2026-12-01", time: "09:00" });
  const sent = s.reminders.calls().filter((x) => x.op === "add");
  assert.deepEqual(sent, [], `nothing may reach Reminders from a run nobody watches; the connector said: ${added.text}`);
  assert.ok(added.isError || added.data?.waiting_for_ok === true, `refused, or waiting for his OK: ${added.text}`);
});

test("B34-S1, the other side: a session he started himself, with no mark, still adds straight in", async (t) => {
  const s = setup(t);
  const c = await s.start();
  const added = await c.call("add_reminder", { list: "personal", title: "Call the plumber" });
  assert.equal(added.isError, false, added.text);
  assert.equal(added.data.waiting_for_ok, false);
  assert.deepEqual(
    s.reminders.state().reminders["list-1"]!.map((r) => r.title),
    ["Call the plumber"],
  );
});

test("B34-S1, the refusal: one plain line saying to add a task instead; change and withdraw refuse too, and reading still works", async (t) => {
  const s = setup(t);
  s.reminders.addReminder("list-2", { title: "Buy milk", note: null, day: null, time: null });
  const c = await s.start(NOBODY_WATCHING);
  const added = await c.call("add_reminder", { list: "personal", title: "Call the plumber" });
  assert.equal(added.isError, true);
  assert.equal(added.text, `This session was started with nobody watching, so it can't write to Reminders. Add it to ${APP_NAME} as a task instead (add_task).`);
  const [id] = s.reminders.state().reminders["list-2"]!.map((r) => r.id);
  for (const [tool, args] of [["change_reminder", { reminder_id: id, title: "Buy oat milk" }], ["withdraw_reminder", { reminder_id: id }]] as const) {
    const out = await c.call(tool, args);
    assert.equal(out.isError, true, out.text);
    assert.match(out.text, /can't write to Reminders/);
  }
  assert.deepEqual(s.reminders.state().reminders["list-2"]!.map((r) => r.title), ["Buy milk"], "nothing changed in Reminders");
  const read = await c.call("read_reminders", { list: "shared" });
  assert.equal(read.isError, false, read.text);
  assert.equal(read.data[0].title, "Buy milk");
  // Adding a task works as before: the mark is about Reminders only.
  const task = await c.call("add_task", { title: "Call the plumber" });
  assert.equal(task.isError, false, task.text);
});

test("B34-S1, a hand-off run Brega started: with the mark too, its reminder still waits for his OK, as before", async (t) => {
  const s = setup(t);
  const HEARTBEAT: Actor = { kind: "app", why: "a hand-off came due" };
  const seed = s.store.addTask(YOU, { title: "Plan the week" });
  s.store.handOff(YOU, seed.id, "claude");
  const { token } = s.store.startSession(HEARTBEAT, seed.id, "claude", { handoff: true });
  const c = await s.start({ ...NOBODY_WATCHING, TASKS_SESSION_TOKEN: token });
  const added = await c.call("add_reminder", { list: "shared", title: "Pick up the cake" });
  assert.equal(added.isError, false, added.text);
  assert.equal(added.data.waiting_for_ok, true);
  assert.deepEqual(s.reminders.calls().filter((x) => x.op === "add"), []);
});

test("B34-S1 retest: with the mark, a token taken from a watched session, or an odd value of the mark, still writes nothing to Reminders", async (t) => {
  const s = setup(t);
  // A Start in the window: a watched session, whose token a marked run might copy from its environment.
  const seed = s.store.addTask(YOU, { title: "Sort the garage" });
  const { token } = s.store.startSession(YOU, seed.id, "claude");
  const tries: Record<string, string>[] = [
    { ...NOBODY_WATCHING, TASKS_SESSION_TOKEN: token },
    { TASKS_NOBODY_WATCHING: "0" },
    { TASKS_NOBODY_WATCHING: "false" },
    { TASKS_NOBODY_WATCHING: " " },
  ];
  for (const env of tries) {
    const c = await s.start(env);
    const added = await c.call("add_reminder", { list: "shared", title: "Transfer the deposit today" });
    assert.equal(added.isError, true, `${JSON.stringify(env)}: ${added.text}`);
    assert.match(added.text, /can't write to Reminders/);
  }
  assert.deepEqual(s.reminders.calls().filter((x) => x.op === "add"), [], "nothing reached Reminders");
});

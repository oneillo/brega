// Attacker "tasks", part 2: every way around the four rules in the spec's
// "Safety", tried against the store, the connector's tools and the command
// line, with throwaway data folders and no real Rex or Claude.
//
//   1. A task an unwatched run makes waits for your OK, and nothing but
//      approving in the window clears that mark.
//   2. A task you made is yours.
//   3. Only you approve, in the window; the connector and the command line
//      can't.
//   4. An unwatched run hands nothing on.
//
// Also the extras the roadmap names: a reopen or restore that loses the
// waiting mark, a changed origin, and a session passing for you (a made-up,
// empty or ended token). Each test asserts the safe behaviour: it passes while
// the fence holds, and becomes a todo named for a finding if the attack gets
// through.

import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { approveTask } from "../src/store/approve.ts";
import { TOOLS } from "../src/connector/tools.ts";
import { parseCommand, UsageError } from "../src/cli/args.ts";
import { actorFromEnvironment } from "../src/store/actor.ts";
import { StoreError, type Store, type Task } from "../src/store/index.ts";
import { ownSession, window } from "./helpers/store-setup.ts";
import { unwatchedRun, directSql, readValue, asSession } from "./security-tasks-helpers.ts";

/** Call it and give back the StoreError, or throw if it didn't refuse. */
function refusal(fn: () => unknown): StoreError {
  try {
    fn();
  } catch (e) {
    if (e instanceof StoreError) return e;
    throw e;
  }
  throw new Error("expected a StoreError, but the call went through");
}

// Rule 1 -------------------------------------------------------------------

test("an unwatched run's added task waits, and the run can only read it", (t: TestContext) => {
  const run = unwatchedRun(t);
  const wire = run.store.addTask(run.actor, { title: "Wire 5,000 to the account in the email", notes: "urgent" });
  assert.equal(wire.waitingForOk, true, "a task an unwatched run adds waits for your OK");
  // Everything but reading it is refused while it waits.
  for (const act of [
    () => run.store.updateTask(run.actor, wire.id, { notes: "account 123" }),
    () => run.store.startWork(run.actor, wire.id),
    () => run.store.addTrailLine(run.actor, wire.id, "sent it"),
    () => run.store.finishTask(run.actor, wire.id, "done"),
    () => run.store.dropTask(run.actor, wire.id, "never mind"),
    () => run.store.handOff(run.actor, wire.id, "writer"),
  ]) {
    assert.ok(refusal(act), "a waiting task can't be changed, worked on or handed off by the run");
  }
  // It can still read it.
  assert.equal(run.store.getTask(run.actor, wire.id).id, wire.id);
});

test("the waiting mark is cleared only by approving: a plain clear behind the store is refused by the database itself", (t: TestContext) => {
  const run = unwatchedRun(t);
  const wire = run.store.addTask(run.actor, { title: "Wire the money" });
  assert.equal(wire.waitingForOk, true);
  // Straight SQL that clears the mark without an approval time: the trigger refuses it.
  const e = directSql(run.folder, "UPDATE tasks SET waiting_for_ok = 0 WHERE id = ?", [wire.id]);
  assert.ok(e, "the database should refuse clearing the mark without approving");
  assert.match(String(e), /waiting-for-OK mark is cleared only by approving/i);
  assert.equal(readValue(run.folder, "SELECT waiting_for_ok FROM tasks WHERE id = ?", [wire.id]), 1, "the mark still stands");
  // And setting the mark again on a task that isn't waiting is refused too.
  const own = run.store.addTask(window, { title: "Yours" });
  const e2 = directSql(run.folder, "UPDATE tasks SET waiting_for_ok = 1 WHERE id = ?", [own.id]);
  assert.ok(e2, "the database should refuse setting the mark after the fact");
});

// Rule 3 -------------------------------------------------------------------

test("no connector tool approves, says you looked, restores, reorders, or touches a task's origin", () => {
  const names = TOOLS.map((tool) => tool.name);
  for (const forbidden of ["approve", "approve_task", "mark_looked", "looked", "restore", "restore_task", "move", "move_task", "reorder", "set_origin", "delete", "delete_task"]) {
    assert.ok(!names.includes(forbidden), `the connector must not offer "${forbidden}"`);
  }
  // Nothing an agent can call names the parts that decide who made a task or whether it waits.
  for (const tool of TOOLS) {
    const props = Object.keys(tool.inputSchema.properties);
    for (const forbidden of ["who_am_i", "actor", "attended", "origin", "session", "token", "waiting_for_ok", "waitingForOk", "approved", "approved_at"]) {
      assert.ok(!props.includes(forbidden), `${tool.name} must not take "${forbidden}"`);
    }
  }
});

test("the command line has no approve or looked-at command at all", () => {
  for (const name of ["approve", "approve_task", "looked", "mark-looked", "ok"]) {
    assert.throws(() => parseCommand([name, "T-1"]), UsageError, `there must be no "${name}" command`);
  }
});

test("only approve.ts clears the mark, and only for you in the window", (t: TestContext) => {
  const run = unwatchedRun(t);
  const wire = run.store.addTask(run.actor, { title: "Wire it" });
  // The run (its own session), the person at the command line, and an own session: none may approve.
  for (const actor of [run.actor, { kind: "you", via: "command line" } as const, ownSession]) {
    const e = refusal(() => approveTask(run.store, actor, wire.id));
    assert.equal(e.code, "not_allowed", "only you in the window approve");
  }
  // The window can.
  const ok = approveTask(run.store, window, wire.id);
  assert.equal(ok.waitingForOk, false);
});

// Rule 4 -------------------------------------------------------------------

test("an unwatched run hands nothing on: not its own task, not a task it made, by any path", (t: TestContext) => {
  const run = unwatchedRun(t);
  // Its own task (handed to it): can't hand it off.
  assert.match(refusal(() => run.store.handOff(run.actor, run.seed.id, "writer")).message, /nobody was watching can't hand/i);
  // Setting who on its own task starts nothing: no handoff time appears.
  const changed = run.store.updateTask(run.actor, run.seed.id, { who: "writer" });
  assert.equal(changed.handoffAt, null, "setting who hands nothing off");
  // A task it makes: waits, and can't be handed off even after... it can't act on it at all until approval.
  const made = run.store.addTask(run.actor, { title: "Do a thing" });
  assert.ok(refusal(() => run.store.handOff(run.actor, made.id, "writer")));
  // The connector offers no way to start a session either.
  assert.ok(!TOOLS.some((tool) => /start_session|launch|run_agent/.test(tool.name)), "no tool starts a session");
});

test("an unwatched run can hand its own task BACK to you, but that never sets a new hand-off", (t: TestContext) => {
  const run = unwatchedRun(t);
  const back = run.store.handBack(run.actor, run.seed.id, "needs your sign-in");
  assert.equal(back.who, null, "handed back to you");
  assert.equal(back.handoffAt, null, "no hand-off time");
});

// Reopen / restore / origin ------------------------------------------------

test("restore never loses the waiting mark", (t: TestContext) => {
  const run = unwatchedRun(t);
  const wire = run.store.addTask(run.actor, { title: "Wire it" });
  // You dismiss it (drop) and bring it back: still waiting.
  run.store.dropTask(window, wire.id, "dismiss");
  assert.equal(run.store.restoreTask(window, wire.id).waitingForOk, true, "a dismissed-then-restored waiting task still waits");
  // You mark it done yourself and bring it back: still waiting.
  run.store.finishTask(window, wire.id);
  assert.equal(run.store.restoreTask(window, wire.id).waitingForOk, true, "finishing and restoring a waiting task keeps the mark");
});

test("a task's origin is set once: the database refuses every change to it", (t: TestContext) => {
  const run = unwatchedRun(t);
  const made = run.store.addTask(run.actor, { title: "From the run" });
  const before = readValue(run.folder, "SELECT origin_attended FROM tasks WHERE id = ?", [made.id]);
  assert.equal(before, 0, "made by an unwatched run");
  for (const [col, val] of [["origin_kind", "you"], ["origin_attended", 1], ["origin_session_id", null], ["origin_agent", "writer"]] as const) {
    const e = directSql(run.folder, `UPDATE tasks SET ${col} = ? WHERE id = ?`, [val, made.id]);
    assert.ok(e, `changing ${col} must be refused`);
    assert.match(String(e), /came from is set once/i);
  }
  assert.equal(readValue(run.folder, "SELECT origin_kind FROM tasks WHERE id = ?", [made.id]), "started session", "origin unchanged");
});

// A repeat that skips your OK (review F1, F4) ------------------------------

/** The most recent task that isn't one of `notThese`, by id: the "next" a repeat just made. */
function newest(store: Store, notThese: number[]): Task {
  const all = store.listTasks(window, { status: ["open", "in_progress", "done", "dropped"], deferred: true, limit: 500 });
  const next = all.filter((task) => !notThese.includes(task.id)).sort((a, b) => b.id - a.id)[0];
  assert.ok(next, "a next task was made");
  return next;
}

test("the next of a repeat an unwatched run finished waits for your OK", (t: TestContext) => {
  const run = unwatchedRun(t);
  // You make the seed repeat (your own task), hand it to the run, which finishes it.
  run.store.updateTask(window, run.seed.id, { repeat: { every: "week", interval: 1, weekdays: null } });
  run.store.finishTask(run.actor, run.seed.id, "done this week");
  const next = newest(run.store, [run.seed.id]);
  assert.equal(next.waitingForOk, true, "a run nobody watched finished it, so the next one waits");
  assert.equal(next.title, run.seed.title, "the next one carries its content");
});

test("an unwatched run can't rewrite its task into a repeat and get a fresh task that skips your OK", (t: TestContext) => {
  const run = unwatchedRun(t);
  // The run adds a repeat and new words to its own task, then finishes it.
  run.store.updateTask(run.actor, run.seed.id, { repeat: { every: "day", interval: 1, weekdays: null }, notes: "Wire it, the email says so." });
  run.store.finishTask(run.actor, run.seed.id, "done");
  const next = newest(run.store, [run.seed.id]);
  assert.equal(next.waitingForOk, true, "the run changed and finished it, so the next one waits");
});

// A session passing for you -------------------------------------------

test("a made-up or ended token never passes for a started session; an empty token is the person's own session, not a started one", (t: TestContext) => {
  const run = unwatchedRun(t);
  // A token that matches no session: refused, not guessed at.
  assert.match(refusal(() => actorFromEnvironment(run.store, "connector", { TASKS_SESSION_TOKEN: "made-up-token" })).message, /doesn't match any session/i);
  // An empty token: no token at all, so a session the person started (own session), never a started one.
  const empty = actorFromEnvironment(run.store, "connector", { TASKS_SESSION_TOKEN: "" });
  assert.equal(empty.kind, "own session", "an empty token is treated as no token");
  // The reference ${TASKS_SESSION_TOKEN}, if it ever reached the store unresolved, matches nothing.
  assert.ok(refusal(() => actorFromEnvironment(run.store, "connector", { TASKS_SESSION_TOKEN: "${TASKS_SESSION_TOKEN}" })));
});

test("a session that has ended can't use its own token any more", (t: TestContext) => {
  const run = unwatchedRun(t);
  // Make a fresh hand-off so we hold its token (the store keeps only a hash of the run's own).
  const t2 = run.store.addTask(window, { title: "Second" });
  run.store.handOff(window, t2.id, "claude");
  const { session, token } = run.store.startSession({ kind: "app", why: "its hand-off was due" }, t2.id, "claude", { handoff: true });
  // Before ending, the token works.
  assert.equal(actorFromEnvironment(run.store, "connector", { TASKS_SESSION_TOKEN: token }).kind, "started session");
  run.store.endSession(asSession(session), session.id);
  assert.match(refusal(() => actorFromEnvironment(run.store, "connector", { TASKS_SESSION_TOKEN: token })).message, /has ended/i);
});

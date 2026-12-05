// The access rules (src/store/access.ts): who may do what to which task.
import test from "node:test";
import assert from "node:assert/strict";
import { byOf, inScope, makesWaitingTasks, marksForReview, ONLY_YOU, refusal, startsAttended, type Action } from "../src/store/access.ts";
import type { Actor, SessionRecord, Task } from "../src/store/types.ts";
import { cli, ownSession as own, window } from "./helpers/store-setup.ts";

const session = (over: Partial<SessionRecord> = {}): SessionRecord => ({
  id: 7, ref: "S-7", taskId: 5, agent: "writer", attended: true, startedBy: "window",
  handoff: false, place: null, startedAt: "2026-11-12T00:00:00.000Z", endedAt: null, endedUnfinished: null, ...over,
});
const watched: Actor = { kind: "started session", via: "connector", session: session() };
const unwatched: Actor = { kind: "started session", via: "connector", session: session({ attended: false, startedBy: "app" }) };
const app: Actor = { kind: "app", why: "repeat" };

const task = (over: Partial<Task> = {}): Task => ({
  id: 5, ref: "T-5", title: "Renew passports", notes: "", deferUntil: null, due: null,
  repeat: null, who: null, suggestedAgent: null, status: "open", handoffAt: null, handoffTries: 0, waitingForOk: false,
  approvedAt: null, origin: byOf(window), createdAt: "", updatedAt: "", finishedAt: null,
  finishedBy: null, toReview: false, position: 0, ...over,
});
const ALL: Action[] = [
  "read", "change", "start_work", "add_trail_line", "finish", "drop", "restore", "hand_off", "hand_back", "start_session",
  "approve", "mark_looked", "move",
];
/** What anyone who can see a task may be allowed to do: everything but what is only yours. */
const SHARED = ALL.filter((a) => !ONLY_YOU.includes(a));

test("only you, in the window, can approve", () => {
  assert.equal(refusal(window, "approve", task({ waitingForOk: true })), null);
  for (const a of [cli, own, watched, unwatched, app]) assert.match(refusal(a, "approve", task({ waitingForOk: true }))!, /Only you/);
});

test("a started session sees only its own task and the ones it added", () => {
  assert.equal(inScope(watched, task({ id: 5 })), true);
  assert.equal(inScope(watched, task({ id: 9, origin: byOf(watched) })), true);
  assert.equal(inScope(watched, task({ id: 9 })), false);
  for (const action of SHARED) {
    assert.match(refusal(watched, action, task({ id: 9, ref: "T-9" }))!, /started for T-5/);
  }
  for (const a of [window, cli, own, app]) assert.equal(inScope(a, task({ id: 9 })), true);
});

test("a task waiting for your OK: agents only read it, nobody hands it off or starts on it", () => {
  const waiting = task({ waitingForOk: true, origin: byOf(unwatched) });
  for (const a of [own, watched, unwatched, app]) {
    assert.equal(refusal(a, "read", waiting), null);
    for (const action of SHARED.filter((x) => x !== "read")) {
      assert.match(refusal(a, action, waiting)!, /waiting for your OK/, `${a.kind} ${action}`);
    }
  }
  for (const a of [window, cli]) {
    assert.match(refusal(a, "hand_off", waiting)!, /Approve it/);
    assert.match(refusal(a, "start_session", waiting)!, /Approve it/);
    for (const action of ["change", "finish", "drop", "restore", "add_trail_line"] as Action[]) assert.equal(refusal(a, action, waiting), null);
  }
});

test("a session nobody watched can't hand any task to an agent, its own included; it can still work on it and hand it back", () => {
  const own = task({ id: 5 });
  for (const action of ["hand_off", "start_session"] as Action[]) {
    assert.match(refusal(unwatched, action, own)!, /nobody was watching can't hand tasks to other agents\. Hand it back/);
    assert.equal(refusal(watched, action, own), null);
  }
  for (const action of ["read", "change", "start_work", "add_trail_line", "finish", "drop", "restore", "hand_back"] as Action[]) {
    assert.equal(refusal(unwatched, action, own), null, action);
  }
});

test("once you approve a task a session nobody watched made, that session can't touch it any more", () => {
  const made = task({ id: 9, ref: "T-9", origin: byOf(unwatched), waitingForOk: false, approvedAt: "2026-11-12T10:00:00.000Z" });
  assert.equal(inScope(unwatched, made), false);
  for (const action of SHARED) assert.match(refusal(unwatched, action, made)!, /You approved T-9/, action);
  // Before approving, it was in scope (and only readable).
  assert.equal(inScope(unwatched, task({ id: 9, origin: byOf(unwatched), waitingForOk: true })), true);
});

test("only a session nobody watched makes tasks that wait, and only the window starts watched sessions", () => {
  assert.equal(makesWaitingTasks(unwatched), true);
  for (const a of [window, cli, own, watched, app]) assert.equal(makesWaitingTasks(a), false);
  assert.equal(startsAttended(window), true);
  for (const a of [cli, own, watched, unwatched, app]) assert.equal(startsAttended(a), false);
});

test("the trail records which agent in which session", () => {
  assert.deepEqual(byOf(unwatched), { kind: "started session", via: "connector", sessionId: 7, agent: "writer", attended: false });
  assert.deepEqual(byOf(cli), { kind: "you", via: "command line", sessionId: null, agent: null, attended: null });
});

test("only you, in the window, say you have looked at what an agent finished", () => {
  const finished = task({ status: "done", toReview: true, finishedBy: byOf(watched) });
  assert.equal(refusal(window, "mark_looked", finished), null);
  for (const a of [cli, own, watched, unwatched, app]) {
    assert.match(refusal(a, "mark_looked", finished)!, /Only you can say you have looked/, a.kind);
  }
});

test("only you arrange the order of your tasks, in the window or at the command line", () => {
  for (const a of [window, cli]) {
    assert.equal(refusal(a, "move", task()), null);
    assert.equal(refusal(a, "move", task({ waitingForOk: true })), null, "a task waiting for your OK can still be moved");
  }
  for (const a of [own, watched, unwatched, app]) assert.match(refusal(a, "move", task())!, /Only you arrange the order/, a.kind);
});

test("a task an agent finishes or drops is put in front of you; one you or the app finish isn't", () => {
  for (const a of [own, watched, unwatched]) assert.equal(marksForReview(a), true, a.kind);
  for (const a of [window, cli, app]) assert.equal(marksForReview(a), false, a.kind);
});

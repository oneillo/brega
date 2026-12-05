// The store's everyday calls, end to end on a real file: add, read, list,
// change, finish, drop, bring back, the trail, hand off, hand back, start
// work, and sessions started and looked up by their token.
import test from "node:test";
import assert from "node:assert/strict";
import { openStore, StoreError } from "../src/store/index.ts";
import { asSession, cli, MINUTE, ownSession, scratchStore, window } from "./helpers/store-setup.ts";

test("a task added is kept, with the ID T-1, and found again after the file is closed and opened", (t) => {
  const { store, clock } = scratchStore(t);
  const task = store.addTask(cli, { title: "Renew passports", notes: "Both of them", due: "2026-12-01", suggestedAgent: "writer" });
  assert.equal(task.ref, "T-1");
  assert.equal(task.status, "open");
  assert.equal(task.due, "2026-12-01");
  assert.equal(task.suggestedAgent, "writer");
  assert.deepEqual([task.finishedBy, task.toReview], [null, false]);
  assert.equal(task.waitingForOk, false);
  assert.equal(task.createdAt, clock().toISOString());
  assert.deepEqual(task.origin, { kind: "you", via: "command line", sessionId: null, agent: null, attended: null });
  store.close();

  const again = openStore(store.file, { now: clock });
  t.after(() => again.close());
  assert.deepEqual(again.getTask(window, 1), task);
  assert.equal(again.addTask(window, { title: "Second" }).ref, "T-2");
});

test("list, change, finish, drop and bring back", (t) => {
  const { store, clock } = scratchStore(t);
  const a = store.addTask(window, { title: "Call Ana" });
  const b = store.addTask(window, { title: "Pay taxes" });
  assert.deepEqual(store.listTasks(window).map((x) => x.ref), ["T-2", "T-1"]);

  clock.advance(MINUTE);
  const changed = store.updateTask(window, a.id, { title: "Call Ana about the lease", deferUntil: "2026-11-13" });
  assert.equal(changed.title, "Call Ana about the lease");
  assert.equal(changed.deferUntil, "2026-11-13");
  assert.equal(changed.updatedAt, clock().toISOString());

  assert.equal(store.startWork(ownSession, a.id).status, "in_progress");
  const done = store.finishTask(ownSession, a.id, "Called her, lease renewed.");
  assert.equal(done.status, "done");
  assert.equal(done.finishedAt, clock().toISOString());
  assert.equal(store.dropTask(window, b.id).status, "dropped");
  assert.deepEqual(store.listTasks(window), []);
  assert.deepEqual(store.listTasks(window, { status: ["done", "dropped"] }).map((x) => x.ref), ["T-2", "T-1"]);
  assert.deepEqual(done.finishedBy, { kind: "own session", via: "connector", sessionId: null, agent: null, attended: null });

  const back = store.restoreTask(window, b.id);
  assert.equal(back.status, "open");
  assert.equal(back.finishedAt, null);

  assert.deepEqual(
    store.trail(window, a.id).map((line) => [line.kind, line.text]),
    [
      ["made", "Made this task."],
      ["changed", 'Changed the title from "Call Ana" to "Call Ana about the lease". Deferred it until 2026-11-13.'],
      ["in_progress", "Started work on it."],
      ["done", "Marked it done: Called her, lease renewed."],
    ],
  );
});

test("a trail line from an agent is kept with who wrote it", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft the post" });
  const line = store.addTrailLine(ownSession, task.id, "Wrote the outline.");
  assert.equal(line.kind, "note");
  assert.equal(line.text, "Wrote the outline.");
  assert.equal(line.by.kind, "own session");
  assert.equal(store.trail(window, task.id).at(-1)!.id, line.id);
});

test("hand off, hand back, and a session started on a task", (t) => {
  const { store, clock } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft the post" });
  const later = new Date(clock().getTime() + 30 * MINUTE);

  const handed = store.handOff(window, task.id, "writer", later);
  assert.equal(handed.who, "writer");
  assert.equal(handed.handoffAt, later.toISOString());
  assert.deepEqual(store.handoffsDue(cli), []);
  clock.advance(30 * MINUTE);
  assert.deepEqual(store.handoffsDue(cli).map((x) => x.ref), ["T-1"]);

  const { session, token } = store.startSession(cli, task.id, "writer", { handoff: true });
  assert.equal(session.ref, "S-1");
  assert.equal(session.taskId, task.id);
  assert.equal(session.attended, false);
  assert.equal(session.startedBy, "command line");
  assert.deepEqual(store.sessionByToken(token), session);
  assert.equal(store.sessionByToken("not-a-token"), null);

  const started = store.getTask(window, task.id);
  assert.equal(started.status, "in_progress");
  assert.equal(started.handoffAt, null);
  assert.equal(started.handoffTries, 1);
  assert.deepEqual(store.handoffsDue(cli), []);

  const agent = asSession(session);
  const back = store.handBack(agent, task.id, "I need the photos first.");
  assert.equal(back.who, null);
  assert.equal(back.status, "open");
  assert.equal(store.trail(window, task.id).at(-1)!.text, "Handed back to you: I need the photos first.");

  const ended = store.endSession(agent, session.id);
  assert.equal(ended.endedAt, clock().toISOString());
});

test("a missing task is not_found", (t) => {
  const { store } = scratchStore(t);
  assert.throws(() => store.getTask(window, 99), (e: unknown) => e instanceof StoreError && e.code === "not_found" && /T-99/.test(e.message));
});

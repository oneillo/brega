// "Finished by agents" (spec: Review): a task an agent finishes or drops is
// marked for your eyes, with who did it. Only the window says you have
// looked (src/store/review.ts), bringing the task back clears the mark too,
// and after 14 days the task leaves Review by itself.
import test from "node:test";
import assert from "node:assert/strict";
import { inReview, StoreError, today, type Actor, type ErrorCode } from "../src/store/index.ts";
import { clearAllLooked, markLooked } from "../src/store/review.ts";
import { app, asSession, cli, DAY, ownSession, scratchStore, window } from "./helpers/store-setup.ts";

const refused = (code: ErrorCode, message?: RegExp) => (e: unknown) =>
  e instanceof StoreError && e.code === code && (message === undefined || message.test(e.message));

test("a task an agent finishes or drops is marked for your eyes, with who did it", (t) => {
  const { store } = scratchStore(t);
  const holder = store.addTask(window, { title: "Draft the post" });
  const watched = asSession(store.startSession(window, holder.id, "writer").session);
  const unwatchedHolder = store.addTask(window, { title: "Sort the inbox" });
  const unwatched = asSession(store.startSession(app("hand-off"), unwatchedHolder.id, "claude").session, "command line");
  const own = store.addTask(window, { title: "Book the dentist" });
  const ownCli: Actor = { kind: "own session", via: "command line" };
  const ownCliTask = store.addTask(window, { title: "Pay the water bill" });
  const dropped = store.addTask(window, { title: "Buy gift cards" });

  const finished = store.finishTask(watched, holder.id, "Drafted and saved.");
  assert.equal(finished.toReview, true);
  assert.deepEqual(finished.finishedBy, { kind: "started session", via: "connector", sessionId: 1, agent: "writer", attended: true });
  const byUnwatched = store.finishTask(unwatched, unwatchedHolder.id);
  assert.equal(byUnwatched.toReview, true);
  assert.deepEqual(byUnwatched.finishedBy, { kind: "started session", via: "command line", sessionId: 2, agent: "claude", attended: false });
  assert.equal(store.finishTask(ownSession, own.id).toReview, true);
  assert.equal(store.finishTask(ownCli, ownCliTask.id).toReview, true);
  const droppedByAgent = store.dropTask(ownSession, dropped.id, "Not needed.");
  assert.equal(droppedByAgent.toReview, true);
  assert.equal(droppedByAgent.finishedBy?.kind, "own session");
});

test("a task you or the app finish or drop isn't marked: you know about it already", (t) => {
  const { store } = scratchStore(t);
  for (const actor of [window, cli, app("the next repeat")]) {
    const a = store.addTask(window, { title: "Finish me" });
    const b = store.addTask(window, { title: "Drop me" });
    const done = store.finishTask(actor, a.id);
    const gone = store.dropTask(actor, b.id);
    assert.equal(done.toReview, false, actor.kind);
    assert.equal(gone.toReview, false, actor.kind);
    assert.equal(done.finishedBy?.kind, actor.kind);
    assert.equal(gone.finishedBy?.kind, actor.kind);
  }
  // An open task is finished by nobody.
  assert.equal(store.addTask(ownSession, { title: "Open" }).finishedBy, null);
});

test("bringing a task back makes it open again: no longer finished by anyone, and out of Review", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft the post" });
  store.finishTask(ownSession, task.id, "Drafted.");
  const back = store.restoreTask(window, task.id);
  assert.deepEqual([back.status, back.toReview, back.finishedBy, back.finishedAt], ["open", false, null, null]);
  // Finished again by you, it stays out of Review.
  assert.equal(store.finishTask(window, task.id).toReview, false);
});

test("only the window says you have looked: one task, or all of them at once", (t) => {
  const { store, clock } = scratchStore(t);
  for (const title of ["One", "Two", "Three"]) store.finishTask(ownSession, store.addTask(window, { title }).id);
  const yours = store.addTask(window, { title: "Yours" });
  store.finishTask(window, yours.id);
  const trailBefore = store.trail(window, 1).length;

  for (const actor of [cli, ownSession, app("tidying"), { kind: "own session", via: "command line" } as Actor]) {
    assert.throws(() => markLooked(store, actor, 1), refused("not_allowed", /Only you can say you have looked at what an agent finished, in the window/));
    assert.throws(() => clearAllLooked(store, actor), refused("not_allowed", /Only you can say you have looked/));
  }
  const session = asSession(store.startSession(window, store.addTask(window, { title: "Holder" }).id, "writer").session);
  assert.throws(() => markLooked(store, session, 1), refused("not_allowed"));
  assert.equal(store.getTask(window, 1).toReview, true, "nothing was cleared");

  clock.advance(DAY);
  const before = store.getTask(window, 1);
  const looked = markLooked(store, window, 1);
  assert.equal(looked.toReview, false);
  assert.equal(looked.status, "done", "it stays done, in the Done tab");
  assert.deepEqual(looked.finishedBy, before.finishedBy, "who finished it is kept");
  assert.equal(store.trail(window, 1).length, trailBefore, "looking adds no trail line");
  assert.equal(looked.updatedAt, before.updatedAt, "and doesn't mark the task as changed");
  assert.throws(() => markLooked(store, window, 1), refused("invalid", /T-1 isn't waiting for you to look at it/));
  assert.throws(() => markLooked(store, window, yours.id), refused("invalid", /isn't waiting/));
  assert.throws(() => markLooked(store, window, 99), refused("not_found", /T-99/));

  assert.equal(clearAllLooked(store, window).shown, 2);
  assert.equal(clearAllLooked(store, window).shown, 0);
  for (const id of [1, 2, 3]) assert.equal(store.getTask(window, id).toReview, false);
});

test("a finished task you haven't looked at leaves Review after 14 days by itself, and stays in Done", (t) => {
  const { store, clock } = scratchStore(t);
  const task = store.finishTask(ownSession, store.addTask(window, { title: "Draft the post" }).id);
  const day = () => today(clock());
  const now = () => store.getTask(window, task.id);
  assert.equal(inReview(now(), day()), true);
  clock.advance(13 * DAY);
  assert.equal(inReview(now(), day()), true, "13 days on");
  clock.advance(DAY);
  assert.equal(inReview(now(), day()), false, "14 days on, it has left");
  assert.equal(now().toReview, true, "nothing was written: it is worked out when read");
  assert.deepEqual(store.listTasks(window, { status: ["done", "dropped"], order: "finished" }).map((x) => x.ref), [task.ref]);
});

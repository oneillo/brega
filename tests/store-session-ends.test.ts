// Sessions that Start and hand-offs run (Batch 3): one at a time on a task,
// a hand-off started only while it is still due (checked under the start's
// own lock, review F6), where a session runs, and what happens to its task
// when it ends before the task is done.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { StoreError, type ErrorCode } from "../src/store/index.ts";
import { app, asSession, cli, MINUTE, ownSession, scratchStore, window } from "./helpers/store-setup.ts";

const refused = (code: ErrorCode, message?: RegExp) => (e: unknown) =>
  e instanceof StoreError && e.code === code && (message === undefined || message.test(e.message));

test("one session at a time on a task: a second start is refused until the first ends", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  const first = store.startSession(window, task.id, "writer").session;
  for (const who of [window, cli, app("hand-off")]) {
    // Named as the window, the notification and tasks show name it (Batch 7's leftover).
    assert.throws(() => store.startSession(who, task.id, "trainer"), refused("running", /^Writer is already working on T-1, in session S-1\.$/));
  }
  assert.equal(store.sessions(window, { taskId: task.id }).length, 1, "nothing was recorded");
  store.endSession(window, first.id);
  assert.equal(store.startSession(window, task.id, "trainer").session.agent, "trainer");
  const advice = store.addTask(window, { title: "Rebalance" });
  store.startSession(window, advice.id, "financial-advisor");
  assert.throws(() => store.startSession(window, advice.id, "claude"), refused("running", /^Financial advisor is already working on T-2, in session S-3\.$/));
});

test("a hand-off is started only while it is still due, so two starters never both start it", (t) => {
  const { store, clock } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  const later = new Date(clock().getTime() + 10 * MINUTE);
  store.handOff(window, task.id, "writer", later);
  const notDue = refused("not_due", /^T-1's hand-off isn't due any more, so nothing was started\.$/);

  // Not yet due.
  assert.throws(() => store.startSession(app("hand-off"), task.id, "writer", { handoff: true }), notDue);
  clock.set(later);
  // Due, but for another agent.
  assert.throws(() => store.startSession(app("hand-off"), task.id, "trainer", { handoff: true }), notDue);
  // Two starts of the one hand-off: the first wins, the second finds it no longer due.
  const { session } = store.startSession(app("hand-off"), task.id, "writer", { handoff: true });
  assert.deepEqual([session.handoff, session.attended, session.startedBy], [true, false, "app"]);
  store.endSession(app("its pane is gone"), session.id); // So "running" can't be why the next is refused.
  store.updateTask(window, task.id, { title: "Draft it" }); // The retry is due now; call it off by hand:
  store.handBack(window, task.id, "I'll do it.");
  assert.throws(() => store.startSession(app("hand-off"), task.id, "writer", { handoff: true }), notDue);

  // Start in the window takes a pending hand-off; the heartbeat's start then finds it gone.
  store.handOff(window, task.id, "writer");
  const fromWindow = store.startSession(window, task.id, "writer").session;
  assert.equal(fromWindow.handoff, false);
  store.endSession(window, fromWindow.id);
  assert.throws(() => store.startSession(app("hand-off"), task.id, "writer", { handoff: true }), notDue);
});

test("two programs starting one hand-off at the same moment: exactly one starts it", async (t) => {
  const { store, folder } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  store.handOff(window, task.id, "writer", new Date(Date.now() - MINUTE));
  const child = `
    import { openStore } from ${JSON.stringify(new URL("../src/store/index.ts", import.meta.url).href)};
    const store = openStore(process.argv[1]);
    const go = Date.now() + 300;
    while (Date.now() < go) {}
    try { store.startSession({ kind: "app", why: "hand-off" }, ${task.id}, "writer", { handoff: true }); console.log("started"); }
    catch (e) { console.log(e.code); }
    store.close();
  `;
  const run = () =>
    new Promise<string>((resolve, reject) => {
      const p = spawn(process.execPath, ["--input-type=module", "-e", child, `${folder}/tasks.db`], { stdio: ["ignore", "pipe", "inherit"] });
      let out = "";
      p.stdout.on("data", (d) => (out += d));
      p.on("error", reject);
      p.on("close", () => resolve(out.trim()));
    });
  const results = (await Promise.all([run(), run(), run()])).sort();
  // The first takes it. The others find either a session running or the hand-off gone.
  assert.equal(results.filter((r) => r === "started").length, 1, results.join(", "));
  for (const r of results.filter((r) => r !== "started")) assert.ok(r === "running" || r === "not_due", r);
  assert.equal(store.sessions(window, { taskId: task.id }).length, 1);
  assert.equal(store.getTask(window, task.id).handoffTries, 1);
});

test("a session started from the window that ends with its task in progress gives the task back to you", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft", suggestedAgent: "writer" });
  const { session } = store.startSession(window, task.id, "writer");
  store.addTrailLine(asSession(session), task.id, "Outline written, stuck on the ending.");
  const ended = store.endSession(asSession(session, "command line"), session.id);
  assert.deepEqual([ended.endedUnfinished, ended.endedAt !== null], [true, true]);
  const now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who, now.handoffAt, now.suggestedAgent], ["open", null, null, "writer"]);
  const last = store.trail(window, task.id).at(-1)!;
  assert.equal(last.kind, "session_ended");
  assert.equal(last.text, "Session S-1 (Writer) ended before T-1 was done, so it is back with you.");
  assert.equal(last.by.sessionId, session.id);
});

test("a session that ends after its task is done, dropped or handed back changes nothing on the task", (t) => {
  const { store } = scratchStore(t);
  for (const finish of ["done", "dropped", "handed back"] as const) {
    const task = store.addTask(window, { title: `Draft ${finish}` });
    const { session } = store.startSession(app("hand-off"), task.id, "writer");
    const agent = asSession(session);
    if (finish === "done") store.finishTask(agent, task.id, "Sent.");
    else if (finish === "dropped") store.dropTask(agent, task.id, "Not needed.");
    else store.handBack(agent, task.id, "Needs your answer.");
    const before = store.getTask(window, task.id);
    const ended = store.endSession(agent, session.id);
    assert.equal(ended.endedUnfinished, false, finish);
    const after = store.getTask(window, task.id);
    assert.deepEqual([after.status, after.who, after.handoffAt], [before.status, before.who, before.handoffAt], finish);
    assert.equal(store.trail(window, task.id).at(-1)!.text, "Session S-" + session.id + " (Writer) ended.");
  }
});

test("a hand-off that ends unfinished is tried once more, then comes back to you with the reason", (t) => {
  const { store, clock } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  store.handOff(window, task.id, "writer");

  const first = store.startSession(app("hand-off"), task.id, "writer", { handoff: true }).session;
  clock.advance(MINUTE);
  store.endSession(app("its Rex pane is gone"), first.id);
  let now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who, now.handoffAt, now.handoffTries], ["open", "writer", clock().toISOString(), 1]);
  assert.equal(store.trail(window, task.id).at(-1)!.text, "Session S-1 (Writer) ended before T-1 was done. It will be tried once more (its Rex pane is gone).");
  assert.deepEqual(store.handoffsDue(cli).map((x) => x.ref), ["T-1"]);

  const second = store.startSession(app("hand-off"), task.id, "writer", { handoff: true }).session;
  store.endSession(asSession(second, "command line"), second.id);
  now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who, now.handoffAt, now.handoffTries], ["open", null, null, 2]);
  assert.equal(store.trail(window, task.id).at(-1)!.text, "Session S-2 (Writer) ended before T-1 was done, for the second time, so it is back with you.");
  assert.deepEqual(store.handoffsDue(cli), []);
});

test("Start on a task with a pending hand-off is your own session: ended unfinished, it comes back to you, not tried again", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  store.handOff(window, task.id, "writer");
  const { session } = store.startSession(window, task.id, "writer");
  store.endSession(window, session.id);
  const now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who, now.handoffAt], ["open", null, null]);
  assert.deepEqual(store.handoffsDue(cli), []);
});

test("where a session runs is noted once, by you or the app, never by an agent", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  const { session } = store.startSession(window, task.id, "writer");
  for (const agent of [asSession(session), ownSession]) {
    assert.throws(() => store.setSessionPlace(agent, session.id, "block:evil"), refused("not_allowed"));
  }
  assert.throws(() => store.setSessionPlace(window, session.id, ""), refused("invalid"));
  assert.throws(() => store.setSessionPlace(window, session.id, "x".repeat(201)), refused("invalid"));
  assert.throws(() => store.setSessionPlace(window, session.id, "block:1\nT-2"), refused("invalid"));
  assert.throws(() => store.setSessionPlace(window, 99, "block:1"), refused("not_found", /S-99/));
  const lines = store.trail(window, task.id).length;
  assert.equal(store.setSessionPlace(app("start"), session.id, "block:1").place, "block:1");
  assert.equal(store.setSessionPlace(window, session.id, "block:1").place, "block:1", "the same place again is fine");
  assert.throws(() => store.setSessionPlace(window, session.id, "block:2"), refused("invalid", /already has its place/));
  assert.equal(store.trail(window, task.id).length, lines, "no trail line");
  store.endSession(window, session.id);
  const other = store.addTask(window, { title: "Other" });
  const late = store.startSession(window, other.id, "writer").session;
  store.endSession(window, late.id);
  assert.throws(() => store.setSessionPlace(window, late.id, "block:3"), refused("invalid", /has ended/));
});

test("listing sessions: newest first, by task, live or ended, since a moment, hand-offs; a session sees only its own", (t) => {
  const { store, clock } = scratchStore(t);
  const a = store.addTask(window, { title: "A" });
  const b = store.addTask(window, { title: "B" });
  const s1 = store.startSession(window, a.id, "writer").session;
  store.endSession(window, s1.id);
  clock.advance(MINUTE);
  const since = clock().toISOString();
  store.handOff(window, a.id, "trainer");
  const s2 = store.startSession(app("hand-off"), a.id, "trainer", { handoff: true }).session;
  const s3 = store.startSession(window, b.id, "claude").session;

  const ids = (list: { id: number }[]) => list.map((s) => s.id);
  assert.deepEqual(ids(store.sessions(window)), [s3.id, s2.id, s1.id]);
  assert.deepEqual(ids(store.sessions(window, { taskId: a.id })), [s2.id, s1.id]);
  assert.deepEqual(ids(store.sessions(window, { live: true })), [s3.id, s2.id]);
  assert.deepEqual(ids(store.sessions(window, { live: false })), [s1.id]);
  assert.deepEqual(ids(store.sessions(window, { startedSince: since })), [s3.id, s2.id]);
  assert.deepEqual(ids(store.sessions(window, { handoff: true })), [s2.id]);
  assert.deepEqual(ids(store.sessions(window, { limit: 1 })), [s3.id]);
  assert.deepEqual(ids(store.sessions(asSession(s2))), [s2.id]);
  assert.throws(() => store.sessions(window, { live: "yes" } as never), refused("invalid"));
  assert.throws(() => store.sessions(window, { who: "x" } as never), refused("invalid"));
});

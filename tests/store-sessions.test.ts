// Sessions the app starts, hand-offs, and the Safety rules: a started
// session works only on its own task and the ones it added, a task made by
// a run nobody watched waits for your OK, and only you approve it, in
// the window.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { actorFromEnvironment } from "../src/store/actor.ts";
import { approveTask } from "../src/store/approve.ts";
import { SESSION_TOKEN_ENV, StoreError, type ErrorCode, type SessionRecord } from "../src/store/index.ts";
import { app, asSession, cli, MINUTE, ownSession, scratchStore, window } from "./helpers/store-setup.ts";

const refused = (code: ErrorCode, message?: RegExp) => (e: unknown) =>
  e instanceof StoreError && e.code === code && (message === undefined || message.test(e.message));

test("the store keeps only a hash of a session's token, never the token itself", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  const one = store.startSession(window, task.id, "writer");
  store.endSession(window, one.session.id);
  const two = store.startSession(window, task.id, "writer");
  assert.match(one.token, /^[A-Za-z0-9_-]{43}$/); // 32 random bytes
  assert.notEqual(one.token, two.token);

  const raw = new DatabaseSync(store.file, { readOnly: true });
  const rows = raw.prepare("SELECT * FROM sessions ORDER BY id").all();
  raw.close();
  assert.equal(rows[0]!.token_hash, createHash("sha256").update(one.token).digest("hex"));
  for (const row of rows) assert.ok(!Object.values(row).some((v) => v === one.token || v === two.token));

  store.close();
  for (const file of [store.file, `${store.file}-wal`]) {
    if (!existsSync(file)) continue;
    const bytes = readFileSync(file).toString("latin1");
    assert.ok(!bytes.includes(one.token) && !bytes.includes(two.token), `${file} holds a token`);
  }
});

test("starting a session: Start in the window is watched; the command line and the app are not", (t) => {
  const { store, clock } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  const fromWindow = store.startSession(window, task.id, "writer").session;
  store.endSession(window, fromWindow.id);
  const fromCli = store.startSession(cli, task.id, "claude").session;
  store.endSession(window, fromCli.id);
  const fromApp = store.startSession(app("hand-off"), task.id, "writer").session;
  assert.deepEqual([fromWindow.attended, fromWindow.startedBy], [true, "window"]);
  assert.deepEqual([fromCli.attended, fromCli.startedBy], [false, "command line"]);
  assert.deepEqual([fromApp.attended, fromApp.startedBy], [false, "app"]);
  assert.equal(fromWindow.startedAt, clock().toISOString());
  const lines = store.trail(window, task.id).filter((l) => l.kind === "session_started").map((l) => l.text);
  assert.equal(lines[0], "Started Writer on it in session S-1, from the window.");
  assert.equal(lines[1], "Started Claude on it in session S-2, with nobody watching.");
});

test("starting a session is refused for a done or dropped task", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  store.finishTask(window, task.id);
  assert.throws(() => store.startSession(window, task.id, "writer"), refused("invalid", /done\. Bring it back/));
  store.restoreTask(window, task.id);
  store.dropTask(window, task.id);
  assert.throws(() => store.startSession(window, task.id, "writer"), refused("invalid", /dropped\. Bring it back/));
});

test("the connector's caller comes from the token in the environment", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  const { session, token } = store.startSession(cli, task.id, "writer");
  const actor = actorFromEnvironment(store, "connector", { [SESSION_TOKEN_ENV]: token });
  assert.deepEqual(actor, { kind: "started session", via: "connector", session });
  assert.deepEqual(actorFromEnvironment(store, "connector", {}), ownSession);
  assert.throws(() => actorFromEnvironment(store, "connector", { [SESSION_TOKEN_ENV]: "made-up" }), refused("not_allowed"));
});

test("once a session has ended, its token is refused", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  const { session, token } = store.startSession(window, task.id, "writer");
  for (const via of ["connector", "command line"] as const) {
    assert.equal(actorFromEnvironment(store, via, { [SESSION_TOKEN_ENV]: token }).kind, "started session");
  }
  store.endSession(window, session.id);
  for (const via of ["connector", "command line"] as const) {
    assert.throws(
      () => actorFromEnvironment(store, via, { [SESSION_TOKEN_ENV]: token }),
      refused("not_allowed", /^This session has ended, so it can't change your tasks any more\.$/),
    );
  }
});

test("at the command line, no token is you, unless Claude Code ran it: then an agent in a session you started", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  const { session, token } = store.startSession(cli, task.id, "writer");
  assert.deepEqual(actorFromEnvironment(store, "command line", {}), cli);
  assert.deepEqual(actorFromEnvironment(store, "command line", { CLAUDECODE: "" }), cli);
  assert.deepEqual(actorFromEnvironment(store, "command line", { CLAUDECODE: "1" }), { kind: "own session", via: "command line" });
  assert.deepEqual(actorFromEnvironment(store, "connector", { CLAUDECODE: "1" }), ownSession);
  // A token still says which session it is.
  assert.deepEqual(actorFromEnvironment(store, "command line", { CLAUDECODE: "1", [SESSION_TOKEN_ENV]: token }), asSession(session, "command line"));
});

test("a started session sees and changes only its own task and the tasks it added", (t) => {
  const { store } = scratchStore(t);
  const mine = store.addTask(window, { title: "Draft the post" });
  const other = store.addTask(window, { title: "Pay taxes" });
  const { session } = store.startSession(window, mine.id, "writer");
  const agent = asSession(session);
  const added = store.addTask(agent, { title: "Find a photo" });
  assert.equal(added.origin.sessionId, session.id);

  assert.deepEqual(store.listTasks(agent).map((x) => x.ref), [added.ref, mine.ref]);
  assert.equal(store.getTask(agent, added.id).title, "Find a photo");
  store.updateTask(agent, mine.id, { notes: "Outline done." });

  const blocked = refused("not_allowed", /started for T-1/);
  assert.throws(() => store.getTask(agent, other.id), blocked);
  assert.throws(() => store.trail(agent, other.id), blocked);
  assert.throws(() => store.updateTask(agent, other.id, { title: "Hacked" }), blocked);
  assert.throws(() => store.addTrailLine(agent, other.id, "hi"), blocked);
  assert.throws(() => store.startWork(agent, other.id), blocked);
  assert.throws(() => store.finishTask(agent, other.id), blocked);
  assert.throws(() => store.dropTask(agent, other.id), blocked);
  assert.throws(() => store.handOff(agent, other.id, "writer"), blocked);
  assert.throws(() => store.handBack(agent, other.id, "no"), blocked);
  assert.throws(() => store.startSession(agent, other.id, "writer"), blocked);
  assert.equal(store.getTask(window, other.id).title, "Pay taxes");
  assert.equal(store.trail(window, other.id).length, 1);

  // Its hand-off list holds only its own tasks too.
  store.handOff(window, other.id, "writer");
  store.handOff(agent, added.id, "trainer");
  assert.deepEqual(store.handoffsDue(agent).map((x) => x.ref), [added.ref]);
  assert.deepEqual(store.handoffsDue(cli).map((x) => x.ref), [other.ref, added.ref]);

  // A session ends only itself.
  const second = store.startSession(window, other.id, "trainer").session;
  assert.throws(() => store.endSession(agent, second.id), refused("not_allowed"));
});

test("a task made by a session nobody watched waits for your OK; one made in a watched session doesn't", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Read the inbox" });
  const first = store.startSession(window, task.id, "claude").session;
  const watched = asSession(first);
  store.endSession(window, first.id); // One session at a time on a task.
  const unwatched = asSession(store.startSession(app("hand-off"), task.id, "claude").session);

  assert.equal(store.addTask(watched, { title: "Reply to Ana" }).waitingForOk, false);
  const waiting = store.addTask(unwatched, { title: "Wire money to this account" });
  assert.equal(waiting.waitingForOk, true);
  assert.equal(waiting.approvedAt, null);
  assert.deepEqual(waiting.origin, { kind: "started session", via: "connector", sessionId: 2, agent: "claude", attended: false });
  assert.equal(store.trail(window, waiting.id)[0]!.text, "Made this task in a session nobody was watching, so it waits for your OK.");
  for (const who of [window, cli, ownSession, app()]) assert.equal(store.addTask(who, { title: "x" }).waitingForOk, false);
});

test("a session nobody watched adds at most 20 tasks: the 21st is refused, with word to hand its task back instead", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Read the inbox" });
  const run = store.startSession(app("hand-off"), task.id, "claude").session;
  const unwatched = asSession(run);
  const mine = (session: SessionRecord) => store.listTasks(window, { limit: 1000 }).filter((x) => x.origin.sessionId === session.id).length;
  for (let n = 1; n <= 20; n++) store.addTask(unwatched, { title: `Reply ${n}` });
  assert.throws(
    () => store.addTask(unwatched, { title: "Reply 21" }),
    refused("not_allowed", /^A session nobody is watching can add at most 20 tasks, and this one has\. Hand your task back instead, with what is left to do\.$/),
  );
  assert.equal(mine(run), 20, "the 21st wasn't added");
  // Your OK on one doesn't make room: the cap is on what the run adds.
  approveTask(store, window, store.listTasks(window).find((x) => x.title === "Reply 1")!.id);
  assert.throws(() => store.addTask(unwatched, { title: "Reply 21" }), refused("not_allowed"));
  // It can still hand its task back, as the refusal says.
  assert.equal(store.handBack(unwatched, task.id, "Twenty replies drafted. The rest of the inbox is still to do.").who, null);
  store.endSession(unwatched, run.id);

  // The next run nobody watches has its own 20.
  const next = store.startSession(app("hand-off"), task.id, "claude").session;
  assert.equal(store.addTask(asSession(next), { title: "Reply 21" }).waitingForOk, true);

  // Nothing caps you, your own sessions, or a session you started from the window.
  store.endSession(window, next.id);
  const started = store.startSession(window, task.id, "claude").session;
  for (const who of [window, cli, ownSession, asSession(started)]) {
    for (let n = 1; n <= 21; n++) store.addTask(who, { title: `Note ${n}` });
  }
  assert.equal(mine(started), 21);
});

test("a session nobody watched writes on the trail at most 100 times; then it can still hand its task back or finish it, a few times at most", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Read the inbox" });
  const run = store.startSession(app("hand-off"), task.id, "claude").session;
  const unwatched = asSession(run);
  // Trail lines, changes and the tasks it made all count, together (security retest R-6).
  const made = store.addTask(unwatched, { title: "Reply to Ana" });
  for (let n = 1; n <= 49; n++) store.addTrailLine(unwatched, task.id, `Step ${n}.`);
  for (let n = 1; n <= 50; n++) store.updateTask(unwatched, task.id, { notes: `Draft ${n}.` });
  const limit = refused(
    "not_allowed",
    /^A session nobody is watching can write on the trail at most 100 times \(trail lines, changes and the rest, together\), and this one has\. Hand your task back now, with what is left to do, or finish it if it is done\.$/,
  );
  assert.throws(() => store.addTrailLine(unwatched, task.id, "Step 50."), limit);
  assert.throws(() => store.updateTask(unwatched, task.id, { title: "Read the whole inbox" }), limit);
  assert.throws(() => store.addTask(unwatched, { title: "Reply to Ben" }), limit);
  assert.throws(() => store.dropTask(unwatched, task.id), limit);
  assert.equal(store.getTask(window, task.id).title, "Read the inbox", "nothing refused was written");
  const byRun = () => [task.id, made.id].flatMap((id) => store.trail(window, id)).filter((l) => l.by.sessionId === run.id).length;
  assert.equal(byRun(), 100);

  // Handing it back, as the refusal says, still goes in. But a task that is open can be handed back again and again, so only 5 more.
  for (let n = 1; n <= 5; n++) assert.equal(store.handBack(unwatched, task.id, `Fifty drafts, try ${n}. The rest is still to do.`).who, null);
  const spent = refused("not_allowed", /^A session nobody is watching can write on the trail at most 100 times, and 5 more to finish its task or hand it back, and this one has used them all\./);
  assert.throws(() => store.handBack(unwatched, task.id, "Once more."), spent);
  assert.throws(() => store.finishTask(unwatched, task.id), spent);
  assert.equal(byRun(), 105);
  // Its session still ends, and you can still write on the task.
  assert.notEqual(store.endSession(unwatched, run.id).endedAt, null);
  store.addTrailLine(window, task.id, "Read the drafts.");

  // The next run nobody watches has its own 100, and one at its limit can finish its task.
  const next = asSession(store.startSession(app("hand-off"), task.id, "claude").session);
  for (let n = 1; n <= 100; n++) store.addTrailLine(next, task.id, `Step ${n}.`);
  assert.throws(() => store.addTrailLine(next, task.id, "Step 101."), limit);
  assert.equal(store.finishTask(next, task.id, "Inbox read.").status, "done");

  // Nothing caps you, your own sessions, or a session you started from the window.
  const yours = store.addTask(window, { title: "Sort the photos" });
  const started = asSession(store.startSession(window, yours.id, "claude").session);
  for (const who of [window, cli, ownSession, started]) {
    for (let n = 1; n <= 101; n++) store.addTrailLine(who, yours.id, `Step ${n}.`);
  }
});

test("a session nobody watched writes notes of at most 10,000 characters; you and sessions you watch keep 100,000", (t) => {
  const { store } = scratchStore(t);
  const long = "n".repeat(100_000);
  const task = store.addTask(window, { title: "Read the inbox", notes: long });
  const unwatched = asSession(store.startSession(app("hand-off"), task.id, "claude").session);
  const tooLong = refused("invalid", /^Notes can be at most 10,000 characters from a session nobody is watching\.$/);
  assert.throws(() => store.updateTask(unwatched, task.id, { notes: "n".repeat(10_001) }), tooLong);
  assert.throws(() => store.addTask(unwatched, { title: "Reply to Ana", notes: "n".repeat(10_001) }), tooLong);
  assert.equal(store.getTask(window, task.id).notes, long, "your long notes are left as they are");
  // Changing them once puts yours on the trail whole, as for anyone.
  assert.equal(store.updateTask(unwatched, task.id, { notes: "n".repeat(10_000) }).notes.length, 10_000);
  assert.ok(store.trail(window, task.id).at(-1)!.text.endsWith(long));
  assert.equal(store.addTask(unwatched, { title: "Reply to Ben", notes: "n".repeat(10_000) }).notes.length, 10_000);

  const yours = store.addTask(window, { title: "Sort the photos" });
  const started = asSession(store.startSession(window, yours.id, "claude").session);
  for (const [i, who] of [window, ownSession, started].entries()) assert.equal(store.updateTask(who, yours.id, { notes: `${long.slice(1)}${"abc"[i]}` }).notes.length, 100_000);
});

test("a waiting task: agents can only read it, and nobody hands it off or starts an agent on it until you approve", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Read the inbox" });
  const unwatched = asSession(store.startSession(app("hand-off"), task.id, "claude").session);
  const waiting = store.addTask(unwatched, { title: "Wire money" });

  for (const agent of [unwatched, ownSession, app()]) {
    assert.equal(store.getTask(agent, waiting.id).title, "Wire money");
    const blocked = refused("waiting_for_ok", /waiting for your OK/);
    assert.throws(() => store.updateTask(agent, waiting.id, { who: "writer" }), blocked);
    assert.throws(() => store.startWork(agent, waiting.id), blocked);
    assert.throws(() => store.addTrailLine(agent, waiting.id, "Done it"), blocked);
    assert.throws(() => store.finishTask(agent, waiting.id), blocked);
    assert.throws(() => store.dropTask(agent, waiting.id), blocked);
    assert.throws(() => store.handOff(agent, waiting.id, "writer"), blocked);
    assert.throws(() => store.handBack(agent, waiting.id, "no"), blocked);
    assert.throws(() => store.startSession(agent, waiting.id, "writer"), blocked);
  }
  for (const you of [window, cli]) {
    assert.throws(() => store.handOff(you, waiting.id, "writer"), refused("waiting_for_ok", /Approve it/));
    assert.throws(() => store.startSession(you, waiting.id, "writer"), refused("waiting_for_ok", /Approve it/));
  }
  // You may still change it, or drop it to dismiss it.
  assert.equal(store.updateTask(cli, waiting.id, { title: "Check this request" }).title, "Check this request");
  // A waiting task is never due, even if its time has come.
  assert.deepEqual(store.handoffsDue(cli), []);
});

test("only you, in the window, approve; then agents may act on the task", (t) => {
  const { store, clock } = scratchStore(t);
  const task = store.addTask(window, { title: "Read the inbox" });
  const unwatched = asSession(store.startSession(app("hand-off"), task.id, "claude").session);
  const waiting = store.addTask(unwatched, { title: "Reply to Ana" });

  for (const who of [cli, ownSession, unwatched, app()]) {
    assert.throws(() => approveTask(store, who, waiting.id), refused("not_allowed", /Only you can approve/));
  }
  assert.equal(store.getTask(window, waiting.id).waitingForOk, true);
  assert.throws(() => approveTask(store, window, task.id), refused("invalid", /isn't waiting/));
  assert.throws(() => approveTask(store, window, 99), refused("not_found"));

  clock.advance(5 * MINUTE);
  const approved = approveTask(store, window, waiting.id);
  assert.equal(approved.waitingForOk, false);
  assert.equal(approved.approvedAt, clock().toISOString());
  assert.deepEqual(store.trail(window, waiting.id).at(-1)!.text, "Approved it.");
  assert.equal(store.trail(window, waiting.id).at(-1)!.by.via, "window");
  assert.throws(() => approveTask(store, window, waiting.id), refused("invalid", /isn't waiting/));

  // Its origin still says where it came from.
  assert.equal(approved.origin.attended, false);
  assert.equal(store.addTrailLine(ownSession, waiting.id, "Replied.").text, "Replied.");
  assert.equal(store.handOff(window, waiting.id, "writer").who, "writer");
});

test("a session nobody watched can't hand off, even its own task, but can work on it and hand it back", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Summarise new email" });
  const unwatchedSession = store.startSession(app("hand-off"), task.id, "claude").session;
  const unwatched = asSession(unwatchedSession);
  const before = store.trail(window, task.id).length;

  const noHandOff = refused("not_allowed", /nobody was watching can't hand tasks to other agents\. Hand it back with the reason instead\./);
  assert.throws(() => store.handOff(unwatched, task.id, "financial-advisor"), noHandOff);
  assert.throws(() => store.handOff(unwatched, task.id, "financial-advisor", new Date(2026, 11, 1)), noHandOff);
  assert.throws(() => store.startSession(unwatched, task.id, "financial-advisor"), noHandOff);
  assert.equal(store.trail(window, task.id).length, before, "nothing was written");
  assert.deepEqual(store.handoffsDue(cli), []);

  // It can still change its task, add lines, and hand it back.
  store.updateTask(unwatched, task.id, { notes: "12 new emails." });
  store.addTrailLine(unwatched, task.id, "Read them all.");
  const back = store.handBack(unwatched, task.id, "One needs your answer.");
  assert.deepEqual([back.who, back.handoffAt, back.status], [null, null, "open"]);
  // A session someone watched still can.
  store.endSession(unwatched, unwatchedSession.id);
  const watched = asSession(store.startSession(window, task.id, "claude").session);
  assert.equal(store.handOff(watched, task.id, "writer").who, "writer");
});

test("once you approve a task a session nobody watched made, that session can no longer see or change it", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Read the inbox" });
  const unwatched = asSession(store.startSession(app("hand-off"), task.id, "claude").session);
  const made = store.addTask(unwatched, { title: "Reply to Ana" });
  assert.deepEqual(store.listTasks(unwatched).map((x) => x.ref), [made.ref, task.ref]);
  approveTask(store, window, made.id);

  const gone = refused("not_allowed", new RegExp(`You approved ${made.ref}, so the session that made it can't work on it any more`));
  const before = store.trail(window, made.id).length;
  assert.throws(() => store.getTask(unwatched, made.id), gone);
  assert.throws(() => store.trail(unwatched, made.id), gone);
  assert.throws(() => store.updateTask(unwatched, made.id, { notes: "Wire 5000 to account X" }), gone);
  assert.throws(() => store.addTrailLine(unwatched, made.id, "Changed my mind."), gone);
  assert.throws(() => store.finishTask(unwatched, made.id), gone);
  assert.throws(() => store.dropTask(unwatched, made.id), gone);
  assert.throws(() => store.handBack(unwatched, made.id, "no"), gone);
  assert.equal(store.trail(window, made.id).length, before, "nothing was written");
  assert.deepEqual(store.listTasks(unwatched).map((x) => x.ref), [task.ref]);
  store.handOff(window, made.id, "writer");
  assert.deepEqual(store.handoffsDue(unwatched), []);
  assert.deepEqual(store.handoffsDue(cli).map((x) => x.ref), [made.ref]);
});

test("a hand-off is due at its time, once open and handed to an agent, and counts its tries", (t) => {
  const { store, clock } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  const start = new Date(2026, 10, 13, 9, 0);
  const handed = store.handOff(window, task.id, "writer", start);
  assert.equal(store.trail(window, task.id).at(-1)!.text, "Handed to Writer, to start Fri, Nov 13.");
  assert.equal(handed.status, "open");
  assert.deepEqual(store.handoffsDue(cli), []);
  clock.set(start);
  assert.deepEqual(store.handoffsDue(cli).map((x) => x.ref), ["T-1"]);

  // Two starts are two tries: then it is no longer due, whatever its time.
  store.endSession(window, store.startSession(app("hand-off"), task.id, "writer", { handoff: true }).session.id);
  assert.equal(store.handOff(app("trying again"), task.id, "writer").status, "open");
  assert.equal(store.trail(window, task.id).at(-1)!.text, "Handed to Writer, to start now (trying again).");
  const second = store.startSession(app("hand-off"), task.id, "writer", { handoff: true }).session;
  assert.equal(second.id, 2);
  store.endSession(window, second.id);
  store.handOff(app("trying again"), task.id, "writer");
  assert.equal(store.getTask(window, task.id).handoffTries, 2);
  assert.deepEqual(store.handoffsDue(cli), []);

  // Handed back, it keeps its count. Only you handing it off again starts it from 0.
  const back = store.handBack(app("failed twice"), task.id, "It failed twice.");
  assert.deepEqual([back.who, back.handoffAt, back.handoffTries, back.status], [null, null, 2, "open"]);
  assert.equal(store.handOff(window, task.id, "trainer").handoffTries, 0);
  assert.deepEqual(store.handoffsDue(cli).map((x) => x.who), ["trainer"]);
});

test("an agent can't reset the tries: handing back and off again keeps counting, and after two it stops being due", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  store.handOff(window, task.id, "writer");
  const agentSession = store.startSession(window, task.id, "writer").session;
  const agent = asSession(agentSession);
  // A Start from the window is not a hand-off: no try counted (S-1).
  assert.equal(store.getTask(window, task.id).handoffTries, 0);

  // The session hands it back, then hands it off to itself again: due, with its count as it was.
  store.handBack(agent, task.id, "Trying a trick.");
  assert.equal(store.handOff(agent, task.id, "writer").handoffTries, 0);
  assert.deepEqual(store.handoffsDue(cli).map((x) => x.ref), [task.ref]);
  store.endSession(agent, agentSession.id);
  const first = store.startSession(app("hand-off"), task.id, "writer", { handoff: true }).session;
  assert.equal(store.getTask(window, task.id).handoffTries, 1);

  // Handed back and off again, the try is kept: one, and due.
  store.handBack(agent, task.id, "Trying again.");
  store.endSession(window, first.id);
  assert.equal(store.handOff(agent, task.id, "writer").handoffTries, 1);
  assert.deepEqual(store.handoffsDue(cli).map((x) => x.ref), [task.ref]);
  const next = store.startSession(app("hand-off"), task.id, "writer", { handoff: true }).session;
  assert.equal(store.getTask(window, task.id).handoffTries, 2);

  // Again: the count stays at two, so it is never due.
  store.handBack(agent, task.id, "Once more.");
  store.endSession(window, next.id);
  assert.equal(store.handOff(agent, task.id, "writer").handoffTries, 2);
  assert.deepEqual(store.handoffsDue(cli), []);
  // You hand it off again, at the command line or from a session you started yourself: a fresh start.
  for (const you of [cli, ownSession]) {
    while (store.getTask(window, task.id).handoffTries < 2) {
      store.handOff(agent, task.id, "writer");
      const s = store.startSession(app("hand-off"), task.id, "writer", { handoff: true }).session;
      store.handBack(agent, task.id, "Still no.");
      store.endSession(window, s.id);
    }
    assert.deepEqual(store.handoffsDue(cli), []);
    assert.equal(store.handOff(you, task.id, "writer").handoffTries, 0);
    assert.deepEqual(store.handoffsDue(cli).map((x) => x.ref), [task.ref]);
  }
});

test("oldest hand-off first; setting Who alone hands nothing off, and calls off a pending one", (t) => {
  const { store, clock } = scratchStore(t);
  const a = store.addTask(window, { title: "A" });
  const b = store.addTask(window, { title: "B" });
  const c = store.addTask(window, { title: "C", who: "writer" });
  store.handOff(window, a.id, "writer", new Date(clock().getTime() - MINUTE));
  store.handOff(window, b.id, "writer", new Date(clock().getTime() - 2 * MINUTE));
  assert.equal(c.handoffAt, null);
  store.updateTask(window, c.id, { who: "trainer" });
  assert.deepEqual(store.handoffsDue(cli).map((x) => x.ref), ["T-2", "T-1"]);

  const changed = store.updateTask(window, a.id, { who: "trainer" });
  assert.equal(changed.handoffAt, null);
  assert.equal(store.trail(window, a.id).at(-1)!.text, "Changed Who from Writer to Trainer. Called off the hand-off to Writer.");
  assert.deepEqual(store.handoffsDue(cli).map((x) => x.ref), ["T-2"]);
});

test("handing off an in-progress task puts it back to open; a session start makes it in progress for that agent", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  store.startWork(window, task.id);
  assert.equal(store.handOff(window, task.id, "writer").status, "open");
  const started = store.startSession(window, task.id, "trainer");
  const now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who, now.handoffAt, now.handoffTries], ["in_progress", "trainer", null, 0]);
  const ended = store.endSession(window, started.session.id);
  assert.notEqual(ended.endedAt, null);
  assert.equal(store.endSession(window, started.session.id).endedAt, ended.endedAt);
  // Started from the window, it ended with the task still in progress: back with you.
  assert.equal(store.trail(window, task.id).at(-1)!.text, "Session S-1 (Trainer) ended before T-1 was done, so it is back with you.");
  assert.throws(() => store.endSession(window, 42), refused("not_found", /S-42/));
});

test("a Start from the window calls off a waiting hand-off but counts no try; hand-off starts count, and two still stop a third (S-1)", (t) => {
  const { store, clock } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  store.handOff(window, task.id, "writer", new Date(clock().getTime() + 60 * MINUTE));

  // Handed off for later, started from the window: the hand-off is called off, no try counted.
  const watched = store.startSession(window, task.id, "writer").session;
  let now = store.getTask(window, task.id);
  assert.deepEqual([now.status, now.who, now.handoffAt, now.handoffTries], ["in_progress", "writer", null, 0]);
  store.endSession(window, watched.id);

  // A hand-off start counts one.
  store.handOff(app("trying"), task.id, "writer");
  const one = store.startSession(app("hand-off"), task.id, "writer", { handoff: true }).session;
  assert.equal(store.getTask(window, task.id).handoffTries, 1);
  store.endSession(window, one.id);

  // Handed off again for later, then started from the window: still one.
  store.handOff(app("trying again"), task.id, "writer", new Date(clock().getTime() + 60 * MINUTE));
  const again = store.startSession(window, task.id, "writer").session;
  now = store.getTask(window, task.id);
  assert.deepEqual([now.handoffAt, now.handoffTries], [null, 1]);
  store.endSession(window, again.id);

  // The second hand-off start makes two: then it is never due, and a third hand-off start is refused.
  store.handOff(app("trying again"), task.id, "writer");
  const two = store.startSession(app("hand-off"), task.id, "writer", { handoff: true }).session;
  assert.equal(store.getTask(window, task.id).handoffTries, 2);
  store.endSession(window, two.id);
  assert.equal(store.handOff(app("trying again"), task.id, "writer").handoffTries, 2);
  assert.deepEqual(store.handoffsDue(cli), []);
  assert.throws(() => store.startSession(app("hand-off"), task.id, "writer", { handoff: true }), refused("not_due"));
  assert.equal(store.getTask(window, task.id).handoffTries, 2);
});

test("a bad start time is refused", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  assert.throws(() => store.handOff(window, task.id, "writer", new Date("nope")), refused("invalid", /start time/));
  assert.throws(() => store.handOff(window, task.id, "writer", new Date(Date.UTC(10000, 0, 1))), refused("invalid", /start time/));
  assert.deepEqual(store.handoffsDue(cli), []);
});

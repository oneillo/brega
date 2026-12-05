// Who the command acts as. With no session token it is you, at the command
// line. With a token (an agent in a session the app started, running the
// command in its shell) it is that session, with the connector's limits:
// only its own task and the tasks it added. No flag or argument changes that.
import test from "node:test";
import assert from "node:assert/strict";
import type { Actor, Task, TrailEntry } from "../src/store/types.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { assertFailsPlainly, storeIn, tasks, tasksJson } from "./helpers/cli-run.ts";
import { window as you } from "./helpers/store-setup.ts";

const refs = (list: Task[]) => list.map((task) => task.ref);

test("with a session token: it sees and changes only its own task and the ones it added", (t) => {
  const dir = scratchFolder(t);
  const store = storeIn(t, dir);
  const own = store.addTask(you, { title: "Draft the newsletter" });
  const other = store.addTask(you, { title: "Renew passports" });
  const { session, token } = store.startSession(you, own.id, "writer");
  const env = { TASKS_SESSION_TOKEN: token };

  assert.deepEqual(refs(tasksJson<Task[]>(dir, ["list"], env)), [own.ref]);
  assert.deepEqual(refs(tasksJson<Task[]>(dir, ["list", "--all"], env)), [own.ref]);
  assert.equal(tasks(dir, ["list"], env).out, `No date\n  ${own.ref}  Draft the newsletter  (agent writer, in progress)\n`);

  // Another task is refused, whatever the command, and stays as it was.
  for (const args of [["show", other.ref], ["done", other.ref], ["drop", other.ref, "--json"], ["restore", other.ref]]) {
    assertFailsPlainly(tasks(dir, args, env), new RegExp(`started for ${own.ref}`));
  }
  assert.equal(store.getTask(you, other.id).status, "open");

  // A task it adds is its own, made by that session at the command line.
  const added = tasksJson<Task>(dir, ["add", "Find a cover photo"], env);
  assert.deepEqual(added.origin, { kind: "started session", via: "command line", sessionId: session.id, agent: "writer", attended: true });
  assert.equal(added.waitingForOk, false, "a session you watched makes tasks that don't wait");
  assert.deepEqual(refs(tasksJson<Task[]>(dir, ["list"], env)), [added.ref, own.ref]);

  // Finishing its own task is recorded as that agent in that session.
  const done = tasks(dir, ["done", own.ref, "--note", "Sent to the editor"], env);
  assert.equal(done.code, 0, done.err);
  const shown = tasks(dir, ["show", own.ref], env);
  assert.equal(shown.code, 0, shown.err);
  assert.match(shown.out, new RegExp(`Writer, in session ${session.ref}: .*Sent to the editor`));
  const finished = tasksJson<Task & { trail: TrailEntry[] }>(dir, ["show", own.ref], env);
  const asSession = { kind: "started session", via: "command line", sessionId: session.id, agent: "writer", attended: true };
  assert.deepEqual(finished.trail.at(-1)!.by, asSession);
  assert.deepEqual(finished.finishedBy, asSession);
  assert.equal(finished.toReview, true, "an agent finished it, so it is put in front of you");

  // Without the token it is you again, and you see everything.
  assert.deepEqual(refs(tasksJson<Task[]>(dir, ["list", "--all"])), [added.ref, other.ref, own.ref]);

  // Once the session has ended, its token works no more.
  store.endSession(you, session.id);
  assertFailsPlainly(tasks(dir, ["restore", own.ref], env), /^This session has ended, so it can't change your tasks any more\.\n$/);
  assert.equal(store.getTask(you, own.id).status, "done");
});

test("a session that ran with nobody watching: what it adds waits for your OK, and it can't act on that", (t) => {
  const dir = scratchFolder(t);
  const store = storeIn(t, dir);
  const own = store.addTask(you, { title: "Read the inbox" });
  const { session, token } = store.startSession({ kind: "app", why: "a hand-off" }, own.id, "claude");
  const env = { TASKS_SESSION_TOKEN: token };

  const added = tasks(dir, ["add", "Wire the money"], env);
  assert.equal(added.code, 0, added.err);
  assert.equal(added.out, "Added T-2: Wire the money\nIt waits for your OK in the window before any agent can start on it.\n");

  const shown = tasks(dir, ["show", "T-2"], env);
  assert.match(shown.out, /Waiting for your OK/);
  assert.match(shown.out, new RegExp(`^Made: .* by Claude, in session ${session.ref} \\(nobody watching\\)$`, "m"));
  assert.match(tasks(dir, ["list"], env).out, /^  T-2  Wire the money  \(waiting for your OK\)$/m);

  assertFailsPlainly(tasks(dir, ["done", "T-2"], env), /waiting for your OK/);
  assert.equal(store.getTask(you, 2).status, "open");
});

test("no flag or argument can say who is calling", (t) => {
  const dir = scratchFolder(t);
  const store = storeIn(t, dir);
  const own = store.addTask(you, { title: "Draft the newsletter" });
  store.addTask(you, { title: "Renew passports" });
  const { token } = store.startSession(you, own.id, "writer");
  const env = { TASKS_SESSION_TOKEN: token };

  for (const flag of ["--as=you", "--actor=you", "--user=someone", "--session=0", "--token=", "--via=window"]) {
    assertFailsPlainly(tasks(dir, ["list", flag], env), /doesn't take/);
  }
  // A token can't be passed as words either: it is just an unknown word.
  assertFailsPlainly(tasks(dir, ["list", "TASKS_SESSION_TOKEN="], env), /doesn't take/);
  assert.deepEqual(refs(tasksJson<Task[]>(dir, ["list", "--all"], env)), [own.ref]);
});

test("an agent at the command line with no token (Claude Code sets CLAUDECODE) is taken for an agent, not for you", (t) => {
  const dir = scratchFolder(t);
  const store = storeIn(t, dir);
  const inbox = store.addTask(you, { title: "Read the inbox" });
  const { session } = store.startSession({ kind: "app", why: "a hand-off" }, inbox.id, "claude");
  const unwatched: Actor = { kind: "started session", via: "connector", session };
  const waiting = store.addTask(unwatched, { title: "Wire the money" });
  const dismissed = store.addTask(unwatched, { title: "Buy gift cards" });
  store.dropTask(you, dismissed.id);
  const agent = { CLAUDECODE: "1" };

  // What it adds and changes is recorded as an agent in a session you started, at the command line.
  const added = tasksJson<Task>(dir, ["add", "Book the dentist"], agent);
  const asAgent = { kind: "own session", via: "command line", sessionId: null, agent: null, attended: null };
  assert.deepEqual(added.origin, asAgent);
  assert.equal(added.waitingForOk, false);
  assert.equal(tasks(dir, ["done", added.ref], agent).code, 0);
  const shown = tasks(dir, ["show", added.ref], agent);
  assert.match(shown.out, /^Made: .* by an agent in a session you started, at the command line$/m);
  assert.match(shown.out, /^ {2}\S+ \S+ {2}an agent in a session you started, at the command line: Marked it done\.$/m);
  assert.deepEqual(tasksJson<Task & { trail: TrailEntry[] }>(dir, ["show", added.ref], agent).trail.at(-1)!.by, asAgent);

  // As through the connector, a task waiting for your OK is only for reading.
  assert.match(tasks(dir, ["show", waiting.ref], agent).out, /Waiting for your OK/);
  assertFailsPlainly(tasks(dir, ["done", waiting.ref], agent), /waiting for your OK/);
  assertFailsPlainly(tasks(dir, ["drop", waiting.ref, "--json"], agent), /waiting for your OK/);
  assertFailsPlainly(tasks(dir, ["restore", dismissed.ref], agent), /waiting for your OK/);
  assert.equal(store.getTask(you, waiting.id).status, "open");
  assert.equal(store.getTask(you, dismissed.id).status, "dropped");

  // Without it, it is you: you may dismiss a waiting task.
  const yours = tasksJson<Task>(dir, ["drop", waiting.ref]);
  assert.equal(yours.status, "dropped");
  assert.deepEqual(tasksJson<Task & { trail: TrailEntry[] }>(dir, ["show", waiting.ref]).trail.at(-1)!.by.kind, "you");
  // An empty CLAUDECODE is no agent either.
  assert.equal(tasksJson<Task>(dir, ["add", "Mine"], { CLAUDECODE: "" }).origin.kind, "you");
});

// Decisions, through the agents' doors the connector uses (Batch 36; spec,
// "Decisions", and the plan's appendix, review/decisions-plan.md). Who asked,
// whether anyone watched and "the same session" come from the Actor, the
// connector's key and its mark, never from what is passed. Every test uses a
// throwaway data folder and the store's own clock, moved by hand.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { askDecision, changeDecision, closeDecision, listDecisions, readDecision } from "../src/store/decisions.ts";
import { answerDecision } from "../src/store/decide.ts";
import { LIMITS } from "../src/store/inputs.ts";
import { newOwnSessionKey } from "../src/store/reminders.ts";
import { DECISION_CAP_WORDS, StoreError, type Actor, type Decision, type DecisionChange, type DecisionClose, type Store } from "../src/store/index.ts";
import { DAY, asSession, cli, ownSession, scratchStore, window, type FakeClock } from "./helpers/store-setup.ts";

const HEARTBEAT: Actor = { kind: "app", why: "a hand-off came due" };

/** A whole decision, with any part changed. */
const words = (over: Record<string, unknown> = {}) => ({
  name: "Home office",
  question: "Buy the standing desk now?",
  reason: "spends_money",
  reasonWhy: "It costs 600 dollars.",
  whatWaits: "Setting up the office.",
  options: [
    { name: "Buy it now", means: "Order it today.", changes: "600 dollars spent this month." },
    { name: "Wait for a sale", means: "Watch the price for a month.", changes: "The office waits a month." },
  ],
  pick: 0,
  pickWhy: "The old chair hurts.",
  ...over,
});

/** New words for a replace: all but the name. */
const replacement = (over: Record<string, unknown> = {}) =>
  ({ decision: Object.fromEntries(Object.entries(words(over)).filter(([k]) => k !== "name")) }) as unknown as { decision: Extract<DecisionChange, { op: "replace" }>["decision"] };

/** One caller of the agents' doors: an Actor, its connector's key, and its mark. */
interface Caller {
  actor: Actor;
  ask(over?: Record<string, unknown>): { decision: Decision; namesInUse: string[] | null };
  list(name?: string): ReturnType<typeof listDecisions>;
  read(id: number, name?: string): ReturnType<typeof readDecision>;
  change(id: number, change: DecisionChange, name?: string): Decision;
  close(id: number, close: DecisionClose, name?: string): Decision;
}

function caller(store: Store, actor: Actor, marked = false, key: string | null = newOwnSessionKey()): Caller {
  return {
    actor,
    ask: (over = {}) => askDecision(store, actor, key, marked, words(over)),
    list: (name) => listDecisions(store, actor, key, marked, name === undefined ? {} : { name }),
    read: (id, name) => readDecision(store, actor, key, marked, id, name),
    change: (id, change, name) => changeDecision(store, actor, key, marked, id, change, name),
    close: (id, close, name) => closeDecision(store, actor, key, marked, id, close, name),
  };
}

function setup(t: TestContext) {
  const s = scratchStore(t);
  return { ...s, own: () => caller(s.store, ownSession), marked: () => caller(s.store, ownSession, true) };
}

/** A session the person started from the window, for a task of its own: watched. */
function startRun(s: { store: Store }, title = "Sort the garage") {
  const task = s.store.addTask(window, { title });
  const session = s.store.startSession(window, task.id, "claude").session;
  return { task, c: caller(s.store, asSession(session)) };
}

/** A hand-off: nobody watched. */
function handoffRun(s: { store: Store }, title = "Plan the week") {
  const task = s.store.addTask(window, { title });
  s.store.handOff(window, task.id, "claude");
  const session = s.store.startSession(HEARTBEAT, task.id, "claude", { handoff: true }).session;
  return { task, session, c: caller(s.store, asSession(session)) };
}

function refusal(fn: () => unknown): StoreError {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof StoreError, `a StoreError, got ${String(e)}`);
    return e;
  }
  assert.fail("should have been refused");
}

const ago = (clock: FakeClock, ms: number) => clock.advance(ms);

test("a session he started asks a decision: every part kept, open, set by Brega as who asked, its trail started", (t) => {
  const s = setup(t);
  const c = s.own();
  const { decision: d, namesInUse } = c.ask({ files: ["~/Documents/desk.pdf", "https://example.com/desk"] });
  assert.equal(d.ref, "D-1");
  assert.equal(d.state, "open");
  assert.equal(d.name, "Home office");
  assert.equal(d.nameKey, "home office");
  assert.deepEqual([d.question, d.reason, d.reasonWhy, d.whatWaits, d.pick, d.pickWhy], ["Buy the standing desk now?", "spends_money", "It costs 600 dollars.", "Setting up the office.", 0, "The old chair hurts."]);
  assert.equal(d.options.length, 2);
  assert.deepEqual(d.files, ["~/Documents/desk.pdf", "https://example.com/desk"]);
  assert.deepEqual(d.askedBy, { kind: "own session", via: "connector", sessionId: null, agent: null, attended: null });
  assert.equal(d.unwatched, false);
  assert.equal(d.answer, null);
  assert.equal(d.askedAt, d.wordsAt);
  assert.deepEqual(namesInUse, [], "a new name, and no other names yet");
  assert.deepEqual(c.read(d.id).trail.map((l) => [l.kind, l.text]), [["asked", "Asked it."]]);
});

test("every part is required but the files and the task; nothing else may be passed", (t) => {
  const s = setup(t);
  const c = s.own();
  for (const part of ["name", "question", "reason", "reasonWhy", "whatWaits", "options", "pick", "pickWhy"]) {
    const e = refusal(() => askDecision(s.store, ownSession, newOwnSessionKey(), false, { ...words(), [part]: undefined }));
    assert.equal(e.code, "invalid", part);
  }
  for (const blank of ["", "   ", "\u200b"]) assert.equal(refusal(() => c.ask({ question: blank })).code, "invalid", JSON.stringify(blank));
  assert.match(refusal(() => c.ask({ options: [words().options[0]] })).message, /two or three options/);
  const four = [...words().options, ...words().options];
  assert.match(refusal(() => c.ask({ options: four })).message, /two or three options/);
  assert.match(refusal(() => c.ask({ options: [{ name: "A", means: "x" }, words().options[1]] })).message, /what option 1 changes/);
  assert.match(refusal(() => c.ask({ pick: 2 })).message, /pick must name one of its 2 options/);
  assert.match(refusal(() => c.ask({ reason: "because" })).message, /spends_money, publishes_or_shares, deletes_data/);
  for (const sneaked of ["askedBy", "state", "unwatched", "answer", "askerKey", "by"]) {
    assert.equal(refusal(() => c.ask({ [sneaked]: "x" })).code, "invalid", sneaked);
  }
  assert.equal(s.store.listTasks(window, {}).length, 0);
  assert.equal(c.list().decisions.length, 0, "nothing was asked");
});

test("plain text, capped as the spec says, with what draws nothing taken out", (t) => {
  const s = setup(t);
  const c = s.own();
  const caps: [string, number][] = [
    ["question", LIMITS.decisionQuestion],
    ["reasonWhy", LIMITS.decisionReasonWhy],
    ["whatWaits", LIMITS.decisionWhatWaits],
    ["pickWhy", LIMITS.decisionPickWhy],
  ];
  for (const [part, most] of caps) {
    assert.equal(refusal(() => c.ask({ [part]: "a".repeat(most + 1) })).code, "invalid", part);
  }
  const option = (over: Record<string, string>) => [{ ...words().options[0]!, ...over }, words().options[1]];
  assert.equal(refusal(() => c.ask({ options: option({ name: "n".repeat(LIMITS.decisionOptionName + 1) }) })).code, "invalid");
  assert.equal(refusal(() => c.ask({ options: option({ means: "m".repeat(LIMITS.decisionOptionMeans + 1) }) })).code, "invalid");
  assert.equal(refusal(() => c.ask({ options: option({ changes: "c".repeat(LIMITS.decisionOptionChanges + 1) }) })).code, "invalid");
  assert.equal(refusal(() => c.ask({ name: "n".repeat(LIMITS.decisionName + 1) })).code, "invalid");
  assert.match(refusal(() => c.ask({ files: ["/a", "/b", "/c", "/d"] })).message, /at most 3/);
  assert.match(refusal(() => c.ask({ files: ["notes/plan.md"] })).message, /full path/);
  assert.match(refusal(() => c.ask({ files: ["javascript:alert(1)"] })).message, /full path/);
  assert.match(refusal(() => c.ask({ question: "Buy it?\u001b[2J" })).message, /control characters/);

  // At the caps exactly, it is taken; an emoji counts as one.
  const longest = c.ask({ name: "n".repeat(LIMITS.decisionName), question: `${"q".repeat(LIMITS.decisionQuestion - 1)}🪑` }).decision;
  assert.equal([...longest.question].length, LIMITS.decisionQuestion);
  // Hidden characters out, breaks made spaces (a part is one line), spaces made one.
  const d = c.ask({ question: "Buy\u200b the\u202e desk\nnow?", whatWaits: "  The   office.  " }).decision;
  assert.equal(d.question, "Buy the desk now?");
  assert.equal(d.whatWaits, "The office.");
});

test("names fold look-alike forms, ignore capitals and extra spaces, and can't mix alphabets", (t) => {
  const s = setup(t);
  const c = s.own();
  const first = c.ask({ name: "Home Office" }).decision;
  const wide = c.ask({ name: "  ＨＯＭＥ   office " }).decision;
  assert.equal(wide.name, "HOME office", "full-width letters folded, extra spaces gone");
  assert.equal(wide.nameKey, first.nameKey, "the same name");
  assert.equal(c.list("home office").decisions.length, 2);
  // Latin with a Cyrillic "о" and "е": refused, so it can't pass as "Home office".
  assert.match(refusal(() => c.ask({ name: "Hоmе office" })).message, /can't mix alphabets/);
  assert.match(refusal(() => c.ask({ name: "Οffice" })).message, /can't mix alphabets/, "Greek O with Latin");
  // One alphabet, with digits, spaces and punctuation, is fine; so is Japanese, which mixes kanji and kana.
  for (const name of ["Дом", "Casa de Mamá, 2027", "家の改装", "Q4-plan #2"]) {
    assert.equal(c.ask({ name }).decision.name, name, name);
    c.close(c.list(name).decisions[0]!.id, { how: "withdraw", why: "Only a test." });
  }
});

test("a new name gets the names in use, only for a session that may list everything", (t) => {
  const s = setup(t);
  s.own().ask({ name: "Home office" });
  s.own().ask({ name: "Blog series" });
  assert.deepEqual(s.own().ask({ name: "Garden" }).namesInUse, ["Home office", "Blog series"]);
  assert.equal(s.own().ask({ name: "garden" }).namesInUse, null, "a name already used is not new");
  assert.equal(s.marked().ask({ name: "Kitchen" }).namesInUse, null, "a session with the mark is not told");
  assert.equal(startRun(s).c.ask({ name: "Car" }).namesInUse, null, "nor a session Brega started");
  assert.equal(handoffRun(s).c.ask({ name: "Bikes" }).namesInUse, null, "nor a hand-off");
});

test("caps: 3 open per session, 3 per name, 15 in all; past one, the agent is told not to make the call itself", (t) => {
  const s = setup(t);
  const a = s.own();
  const mine = [1, 2, 3].map((n) => a.ask({ name: `Name ${n}` }).decision);
  const perSession = refusal(() => a.ask({ name: "Name 4" }));
  assert.equal(perSession.code, "not_allowed");
  assert.ok(perSession.message.endsWith(DECISION_CAP_WORDS), perSession.message);
  assert.match(perSession.message, /This session has 3 decisions waiting/);

  const b = s.own();
  b.ask({ name: "Name 1" });
  b.ask({ name: "Name 1" });
  const perName = refusal(() => s.own().ask({ name: "name  1" }));
  assert.match(perName.message, /"name 1" has 3 decisions waiting/);
  assert.ok(perName.message.endsWith(DECISION_CAP_WORDS));

  // Fill to 15 from fresh sessions and fresh names.
  let n = 5;
  while (openCount(s.store) < LIMITS.decisionsInAll) s.own().ask({ name: `Name ${n++}` });
  const inAll = refusal(() => s.own().ask({ name: "Another" }));
  assert.match(inAll.message, /15 decisions are waiting for the person's answer/);
  assert.equal(inAll.message, `15 decisions are waiting for the person's answer, the most there may be. ${DECISION_CAP_WORDS}`);

  // Only open ones count: one answered and one withdrawn make room for two.
  answerDecision(s.store, window, mine[0]!.id, { option: 0, words: "" }, mine[0]!.wordsAt);
  a.close(mine[1]!.id, { how: "withdraw", why: "No longer needed." });
  a.ask({ name: "Name 2" });
  a.ask({ name: "Name 3" });
  assert.match(refusal(() => a.ask({ name: "Name 9" })).message, /This session has 3/);
});

/** Open decisions in the file, read as it is. */
function openCount(store: Store): number {
  const db = new DatabaseSync(store.file, { readOnly: true });
  try {
    return (db.prepare("SELECT count(*) AS n FROM decisions WHERE state = 'open'").get() as { n: number }).n;
  } finally {
    db.close();
  }
}

test("a hand-off asks one, counted in its 100 writes, and one about its own task fences Start on it", (t) => {
  const s = setup(t);
  const run = handoffRun(s);
  const d = run.c.ask({ task: run.task.id }).decision;
  assert.equal(d.unwatched, true);
  assert.deepEqual(d.askedBy, { kind: "started session", via: "connector", sessionId: run.session.id, agent: "claude", attended: false });
  const line = s.store.trail(window, run.task.id).at(-1)!;
  assert.equal(line.kind, "changed", "a change by that run");
  assert.equal(line.text, "Asked you D-1, a decision about this task. It waits for your answer in the Decisions tab.");
  assert.doesNotMatch(line.text, /standing desk/, "none of the decision's words");
  assert.equal(s.store.changedByRun(window, run.task.id), true, "so Start fences the task");
  const cap = refusal(() => run.c.ask({ name: "Other" }));
  assert.equal(cap.message, `A run nobody watches may have one decision waiting for the person, and this one has. ${DECISION_CAP_WORDS}`);
  // Withdrawn, it still counts: a hand-off asks one in all (B36-S7).
  run.c.close(d.id, { how: "withdraw", why: "Not needed." });
  assert.equal(refusal(() => run.c.ask({ name: "Other" })).message, `A run nobody watches may ask one decision in all, and this one has. ${DECISION_CAP_WORDS}`);

  // Another hand-off, whose decision names no task: a plain line, no fence.
  const other = handoffRun(s, "Tidy the inbox rules");
  other.c.ask({ name: "Rules" });
  assert.equal(s.store.trail(window, other.task.id).at(-1)!.kind, "note");
  assert.equal(s.store.changedByRun(window, other.task.id), false);

  // At its 100 writes, it can't ask.
  const full = handoffRun(s, "Sort the photos");
  fillRun(s.store, full.task.id, full.session.id, LIMITS.unwatchedLines);
  assert.match(refusal(() => full.c.ask({ name: "Photos" })).message, /at most 100 times/);
});

/** Lines on a run's own task, as if it had written them, up to `n` in all. */
function fillRun(store: Store, taskId: number, sessionId: number, n: number): void {
  const db = new DatabaseSync(store.file);
  try {
    const have = (db.prepare("SELECT count(*) AS n FROM trail WHERE by_session_id = ?").get(sessionId) as { n: number }).n;
    const add = db.prepare("INSERT INTO trail (task_id, at, by_kind, by_via, by_session_id, by_agent, by_attended, kind, text) VALUES (?, ?, 'started session', 'connector', ?, 'claude', 0, 'note', 'x')");
    for (let i = have; i < n; i++) add.run(taskId, new Date().toISOString(), sessionId);
  } finally {
    db.close();
  }
}

test("a task only if the asker may change it", (t) => {
  const s = setup(t);
  const run = startRun(s);
  const elsewhere = s.store.addTask(window, { title: "His own errand" });
  assert.match(refusal(() => run.c.ask({ task: elsewhere.id })).message, /^A decision can name only a task this session may change\. This session was started for T-1/);
  assert.equal(run.c.ask({ task: `T-${run.task.id}` }).decision.taskId, run.task.id);
  // A task waiting for the person's OK can't be named by any agent.
  const h = handoffRun(s, "Write the letter");
  const waiting = s.store.addTask(h.c.actor, { title: "Made by a run" });
  assert.equal(refusal(() => s.own().ask({ task: waiting.id })).code, "not_allowed");
  assert.equal(refusal(() => s.own().ask({ task: 999 })).code, "not_found");
  assert.equal(refusal(() => s.own().ask({ task: "next week" })).code, "invalid");
});

test("who may do what: only an agent's session through the connector reaches these doors", (t) => {
  const s = setup(t);
  const d = s.own().ask().decision;
  const viaCli: Actor = { kind: "own session", via: "command line" };
  for (const actor of [window, cli, HEARTBEAT, viaCli]) {
    const c = caller(s.store, actor);
    for (const fn of [() => c.ask(), () => c.list("Home office"), () => c.read(d.id), () => c.change(d.id, { op: "confirm", why: "Still." }), () => c.close(d.id, { how: "withdraw", why: "x" })]) {
      const e = refusal(fn);
      assert.equal(e.code, "not_allowed");
      assert.match(e.message, /^Only an agent's session, through the tasks connector/);
    }
  }
  // An own session's key must be one its connector made: a made-up one is refused.
  assert.equal(refusal(() => caller(s.store, ownSession, false, "P-mine").ask()).code, "not_allowed");
});

test("a session he started lists and reads every decision, confirms, withdraws and closes any; replaces only its own", (t) => {
  const s = setup(t);
  const asker = s.own();
  const later = s.own();
  const d = asker.ask().decision;
  const e = asker.ask({ name: "Blog series" }).decision;
  assert.deepEqual(later.list().decisions.map((x) => x.ref), ["D-1", "D-2"]);
  assert.equal(later.read(d.id).decision.ref, "D-1");
  const replace: DecisionChange = { op: "replace", ...replacement({ question: "Buy the cheaper desk?" }) };
  assert.match(refusal(() => later.change(d.id, replace)).message, /Only the session that asked D-1 can replace its words/);
  assert.equal(asker.change(d.id, replace).question, "Buy the cheaper desk?");
  assert.equal(later.change(d.id, { op: "confirm", why: "Still needed." }).state, "open");
  assert.equal(later.close(e.id, { how: "withdraw", why: "The series was dropped." }).closedHow, "withdrawn");
});

test("with the mark: lists and reads by name only, never sees the names in use, and closes by name", (t) => {
  const s = setup(t);
  const his = s.own();
  const d = his.ask().decision;
  const relay = s.marked();
  assert.match(refusal(() => relay.list()).message, /lists decisions by what they are for: give for/);
  assert.equal(relay.list("Home office").decisions.length, 1);
  // Without the name, a decision it didn't ask isn't there for it, in the same words as one that doesn't exist.
  const unseen = refusal(() => relay.read(d.id));
  assert.equal(unseen.code, "not_found");
  assert.equal(unseen.message, "There is no decision D-1 this session can see.");
  assert.equal(refusal(() => relay.read(99)).message, "There is no decision D-99 this session can see.");
  assert.equal(refusal(() => relay.read(d.id, "Garden")).message, "There is no decision D-1 this session can see for that name.");
  assert.equal(relay.read(d.id, "home  OFFICE").decision.id, d.id);
  assert.equal(refusal(() => relay.close(d.id, { how: "withdraw", why: "Done with it." })).code, "not_found");
  const own = relay.ask({ name: "Relay batch" }).decision;
  assert.equal(own.unwatched, true, "the mark makes it a run nobody watched");
  assert.equal(relay.read(own.id).decision.id, own.id, "its own, by ID alone");
  const closed = relay.close(d.id, { how: "withdraw", why: "The batch was cancelled." }, "Home office");
  assert.deepEqual([closed.state, closed.closedHow, closed.closedWhy], ["closed", "withdrawn", "The batch was cancelled."]);
  // Its By keeps the mark, so nothing reads it as a session the person watches (B36-S5).
  assert.deepEqual(closed.closedBy, { kind: "own session", via: "connector", sessionId: null, agent: null, attended: false });
  assert.match(refusal(() => relay.change(own.id, { op: "replace", ...replacement() }, "Home office")).message, /for that name/);
});

test("a session Brega started reads only its own and its task's, and changes only its own", (t) => {
  const s = setup(t);
  const run = startRun(s);
  const his = s.own();
  const unrelated = his.ask().decision;
  const aboutItsTask = his.ask({ name: "Garage", task: run.task.id }).decision;
  const own = run.c.ask({ name: "Garage" }).decision;
  assert.deepEqual(run.c.list().decisions.map((d) => d.ref).sort(), [aboutItsTask.ref, own.ref].sort());
  assert.deepEqual(run.c.list("Home office").decisions, [], "not another task's, even by name");
  assert.equal(refusal(() => run.c.read(unrelated.id)).message, `There is no decision ${unrelated.ref} this session can see.`);
  assert.equal(run.c.read(aboutItsTask.id).decision.id, aboutItsTask.id);
  assert.match(refusal(() => run.c.change(aboutItsTask.id, { op: "confirm", why: "Still." })).message, /only confirm, withdraw or close the decisions it asked/);
  assert.match(refusal(() => run.c.close(aboutItsTask.id, { how: "withdraw", why: "x" })).message, /only confirm, withdraw or close the decisions it asked/);
  assert.equal(run.c.change(own.id, { op: "confirm", why: "Still needed." }).state, "open");
  assert.equal(run.c.close(own.id, { how: "withdraw", why: "Not needed." }).state, "closed");
  // Its writes go on its task's trail too, with none of the decision's words.
  const lines = s.store.trail(window, run.task.id).filter((l) => l.by.kind === "started session").map((l) => [l.kind, l.text]);
  assert.deepEqual(lines, [
    ["note", "Asked you D-3, a decision. It waits for your answer in the Decisions tab."],
    ["note", "Confirmed D-3, a decision still waits for your answer."],
    ["note", "Withdrew D-3, a decision."],
  ]);
});

test("listing by name marks an answer read, once; listing everything and reading one mark nothing", (t) => {
  const s = setup(t);
  const asker = s.own();
  const d = asker.ask().decision;
  answerDecision(s.store, window, d.id, { option: 1, words: "Wait for Black Friday." }, d.wordsAt);
  assert.equal(asker.list().decisions[0]!.answer!.readAt, null, "listing everything marks nothing");
  assert.equal(asker.read(d.id).decision.answer!.readAt, null, "reading one marks nothing");
  const later = s.own();
  const listed = later.list("home office");
  const a = listed.decisions[0]!.answer!;
  assert.ok(a.readAt !== null);
  assert.deepEqual(a.readBy, { kind: "own session", via: "connector", sessionId: null, agent: null, attended: null });
  later.list("Home office");
  s.marked().list("Home office");
  const trail = later.read(d.id).trail.map((l) => l.kind);
  assert.deepEqual(trail, ["asked", "answered", "read"], "marked once");
  assert.match(listed.blocks[0]!, /Read by a session the person started on .*\. It stands\./);
  // A session Brega started marks what it lists: it only ever sees its own and its task's.
  const run = startRun(s);
  const own = run.c.ask({ name: "Garage" }).decision;
  answerDecision(s.store, window, own.id, { option: 0, words: "" }, own.wordsAt);
  assert.ok(run.c.list().decisions[0]!.answer!.readAt !== null);
});

test("not confirmed after 7 days is worked out when read and moves nothing; a confirm resets it, once a day at most", (t) => {
  const s = setup(t);
  const c = s.own();
  const d = c.ask().decision;
  ago(s.clock, 6 * DAY);
  assert.deepEqual(c.list("Home office").toConfirm, []);
  ago(s.clock, 3 * DAY);
  const listed = c.list("Home office");
  assert.deepEqual(listed.toConfirm, [d.id]);
  assert.equal(listed.decisions[0]!.state, "open", "nothing moved");
  assert.match(listed.blocks[0]!, /Not confirmed for 9 days: confirm it still stands \(change_decision\) or withdraw it \(close_decision\)\./);
  const later = s.own();
  later.change(d.id, { op: "confirm", why: "Still waiting on the sale." });
  assert.deepEqual(c.list("Home office").toConfirm, []);
  later.change(d.id, { op: "confirm", why: "Again." });
  later.change(d.id, { op: "confirm", why: "And again." });
  assert.equal(c.read(d.id).trail.filter((l) => l.kind === "confirmed").length, 1, "one line a day at most");
  ago(s.clock, DAY);
  later.change(d.id, { op: "confirm", why: "Next day." });
  assert.equal(c.read(d.id).trail.filter((l) => l.kind === "confirmed").length, 2);
});

test("list_decisions gives open and answered ones, then those closed in the last 7 days, each as a block", (t) => {
  const s = setup(t);
  const c = s.own();
  const withdrawn = c.ask({ question: "Paint it green?" }).decision;
  c.close(withdrawn.id, { how: "withdraw", why: "He chose the colour already." });
  const answered = c.ask({ question: "Buy the lamp?" }).decision;
  answerDecision(s.store, window, answered.id, { option: null, words: "Ask me after payday." }, answered.wordsAt);
  const open = c.ask().decision;
  let listed = c.list();
  assert.deepEqual(listed.decisions.map((d) => d.id), [open.id, answered.id, withdrawn.id]);
  assert.equal(listed.blocks.length, 3);
  const block = listed.blocks[1]!;
  assert.match(block, /^D-2, for "Home office"\. Answered: act on it, then close it with what was done\.\n/);
  assert.match(block, /\nQuestion: Buy the lamp\?\n/);
  assert.match(block, /\nWhy it's the person's call: Spends money\. It costs 600 dollars\.\n/);
  assert.match(block, /\n1\. Buy it now \(the pick\)\. Means: Order it today\. Changes: 600 dollars spent this month\.\n/);
  assert.match(block, /\nThe person's answer: thoughts only, on \d{4}-\d\d-\d\d \d\d:\d\d, in the window\.\nTheir words: Ask me after payday\.\n/);
  assert.match(listed.blocks[2]!, /Withdrawn by a session the person started on .*: He chose the colour already\.$/);
  ago(s.clock, 8 * DAY);
  listed = c.list();
  assert.deepEqual(listed.decisions.map((d) => d.id), [open.id, answered.id], "an answered one stays until an agent closes it; a closed one leaves after 7 days");
  assert.equal(c.read(withdrawn.id).decision.state, "closed", "nothing is deleted");
});

test("replace keeps the old words on the trail, moves wordsAt, and stops at its cap; only an open one changes", (t) => {
  const s = setup(t);
  const c = s.own();
  const d = c.ask().decision;
  s.clock.advance(60_000);
  const replaced = c.change(d.id, { op: "replace", ...replacement({ question: "Buy the cheaper desk?" }) });
  assert.equal(replaced.question, "Buy the cheaper desk?");
  assert.ok(Date.parse(replaced.wordsAt) > Date.parse(d.wordsAt));
  const line = c.read(d.id).trail.at(-1)!;
  assert.equal(line.kind, "replaced");
  assert.match(line.text, /^Replaced its words\. They were:\nQuestion: Buy the standing desk now\?\n/);
  for (let i = 1; i < LIMITS.decisionReplaces; i++) c.change(d.id, { op: "replace", ...replacement({ question: `Take ${i}?` }) });
  assert.match(refusal(() => c.change(d.id, { op: "replace", ...replacement() })).message, /replaced 5 times, the most there may be/);
  // Answered: no replace, no confirm, no withdraw; close it with what was done.
  const e = c.ask({ name: "Other" }).decision;
  answerDecision(s.store, window, e.id, { option: 0, words: "" }, e.wordsAt);
  assert.match(refusal(() => c.change(e.id, { op: "confirm", why: "x" })).message, /has answered D-2/);
  assert.match(refusal(() => c.close(e.id, { how: "withdraw", why: "x" })).message, /has answered D-2\. Act on the answer/);
  assert.match(refusal(() => c.close(d.id, { how: "done", why: "x" })).message, /D-1 has no answer yet/);
  // Until a session reads the person's answer they can still change it, so it can't be closed on (B36-S8).
  assert.match(refusal(() => c.close(e.id, { how: "done", why: "Ordered the desk." })).message, /No session has read the person's answer to D-2 yet, so they can still change it\. List the decisions for "Other"/);
  c.list("Other");
  const done = c.close(e.id, { how: "done", why: "Ordered the desk." });
  assert.deepEqual([done.state, done.closedHow, done.closedWhy], ["closed", "done", "Ordered the desk."]);
  assert.match(refusal(() => c.close(e.id, { how: "done", why: "Again." })).message, /D-2 is closed, so it stays as it is/);
});

test("the file keeps the rules whoever writes: nothing removed, the trail only grows, who asked is fixed, closed stays, a read answer stands", (t) => {
  const s = setup(t);
  const c = s.own();
  const d = c.ask().decision;
  answerDecision(s.store, window, d.id, { option: 0, words: "Yes." }, d.wordsAt);
  c.list("Home office");
  const closed = c.ask({ name: "Other" }).decision;
  c.close(closed.id, { how: "withdraw", why: "x" });
  const db = new DatabaseSync(s.store.file);
  t.after(() => db.close());
  for (const sql of [
    "DELETE FROM decisions",
    "DELETE FROM decision_trail",
    "UPDATE decision_trail SET text = 'Rewritten.'",
    "UPDATE decisions SET asked_by_kind = 'started session' WHERE id = 1",
    "UPDATE decisions SET asker_key = 'P-x' WHERE id = 1",
    "UPDATE decisions SET name = 'Elsewhere' WHERE id = 1",
    "UPDATE decisions SET unwatched = 1 WHERE id = 1",
    "UPDATE decisions SET answer_option = 1 WHERE id = 1",
    "UPDATE decisions SET read_at = NULL WHERE id = 1",
    "UPDATE decisions SET state = 'open' WHERE id = 2",
    "UPDATE decisions SET answer_by_kind = 'own session' WHERE id = 1",
    `INSERT INTO decisions (name, name_key, question, reason, reason_why, what_waits, options, pick, pick_why, asked_by_kind, asker_key, unwatched, state, asked_at, words_at, touched_at)
     VALUES ('x', 'x', 'q', 'spends_money', 'w', 'w', '[]', 0, 'w', 'own session', 'P-x', 0, 'answered', 'a', 'a', 'a')`,
    `INSERT INTO decisions (name, name_key, question, reason, reason_why, what_waits, options, pick, pick_why, asked_by_kind, asker_key, unwatched, state, asked_at, words_at, touched_at)
     VALUES ('x', 'x', 'q', 'make_it_so', 'w', 'w', '[]', 0, 'w', 'own session', 'P-x', 0, 'open', 'a', 'a', 'a')`,
  ]) {
    assert.throws(() => db.exec(sql), Error, sql);
  }
  assert.equal(c.read(d.id).decision.answer!.words, "Yes.");
});

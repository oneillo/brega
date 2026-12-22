// Decisions: the calls only the person can make (Batch 36; the behaviour is
// spec.md, "Decisions", the plan is review/decisions-plan.md, and the shapes
// are at the end of types.ts). These are the agents' doors, through the
// connector: ask, list, read, replace or confirm, and withdraw or close. The
// person's answer is the window's own door, decide.ts, which nothing the
// connector loads can reach, or through a session they opened,
// answer-session.ts (Batch 37). Every agent's line on a decision's trail keeps
// the session's key, so the one that asked, replaced or confirmed it can't
// record the person's answer.
//
// The rules, kept here whoever calls:
// - Who may do what is access.ts (decisionRefusal). Who asked, whether
//   anyone watched and "the same session" come from the Actor, the
//   connector's key (sessionKeyOf, as for reminders) and the connector's
//   mark, never from what the agent passes.
// - Every decision waits for the person's answer. Past a cap the agent is told
//   not to make the call itself (DECISION_CAP_WORDS). The caps count open ones,
//   but for how many one session may ask in all (B36-S7).
// - A started session's every write here also writes one line on its task,
//   with none of the decision's words, so a run nobody watched counts it in
//   its 100 writes (db.ts, withinRunLimit). When such a run's decision names
//   its own task, the line is a change by that run, so Start fences the task
//   (Batch 31).
// - "Not confirmed" is worked out when read, from the last ask, replace or
//   confirm. It moves nothing.
// - Nothing is removed: a withdrawn or closed decision stays in the file.

import type { DatabaseSync } from "node:sqlite";
import { APP_NAME } from "../name.ts";
import {
  byOf,
  DECISIONS_AGENTS_ONLY,
  decisionAgent,
  decisionInScope,
  decisionRefusal,
  decisionUnwatched,
  refusal,
  seesAllDecisions,
  unwatched,
  type DecisionAct,
  type DecisionCaller,
} from "./access.ts";
import { addTrail, immediate, readTask, waitingTurn, withinRunLimit } from "./db.ts";
import type { Store } from "./index.ts";
import * as input from "./inputs.ts";
import { laterThan, sessionKeyOf, withFile } from "./reminders.ts";
import {
  DECISION_CAP_WORDS,
  DECISION_REASONS,
  decisionRef,
  parseTaskRef,
  REASON_WORDS,
  StoreError,
  taskRef,
  type Actor,
  type By,
  type Decision,
  type DecisionChange,
  type DecisionClose,
  type DecisionFilter,
  type DecisionId,
  type DecisionListing,
  type DecisionOption,
  type DecisionReason,
  type DecisionTrailEntry,
  type DecisionTrailKind,
  type Moment,
  type NewDecision,
  type TaskId,
} from "./types.ts";

const DAY_MS = 24 * 60 * 60_000;

const refused = (message: string) => new StoreError("not_allowed", message);
const invalid = (message: string) => new StoreError("invalid", message);

// Who.

/** The caller, worked out: never from the agent. Refuses anyone but an agent's session through the connector. */
function callerOf(actor: Actor, key: string | null, nobodyWatching: boolean): DecisionCaller {
  if (!decisionAgent(actor)) throw refused(DECISIONS_AGENTS_ONLY);
  return { actor, key: sessionKeyOf(actor, key), marked: nobodyWatching === true };
}

/** Throws access.ts's refusal, if there is one. */
function allow(c: DecisionCaller, act: DecisionAct, d: Decision | null, named: string | null): void {
  const no = decisionRefusal(c, act, d, named);
  if (no !== null) throw new StoreError(no.code, no.why);
}

// Rows.

interface DecisionRow {
  [column: string]: unknown;
  id: number;
  name: string;
  name_key: string;
  question: string;
  reason: DecisionReason;
  reason_why: string;
  what_waits: string;
  options: string;
  pick: number;
  pick_why: string;
  files: string;
  task_id: number | null;
  asker_key: string;
  unwatched: number;
  state: Decision["state"];
  asked_at: string;
  words_at: string;
  touched_at: string;
  replaces: number;
  answer_option: number | null;
  answer_words: string | null;
  answer_at: string | null;
  answer_through: string | null;
  read_at: string | null;
  closed_at: string | null;
  closed_how: Decision["closedHow"];
  closed_why: string | null;
}

const flag = (n: unknown) => (n === null || n === undefined ? null : n === 1);

/** A By kept as columns named `<prefix>_kind`, `<prefix>_via` and so on. Null when there is none. */
function byFrom(r: DecisionRow, prefix: string): By | null {
  const kind = r[`${prefix}_kind`] as By["kind"] | null;
  if (kind === null || kind === undefined) return null;
  return {
    kind,
    via: (r[`${prefix}_via`] as By["via"]) ?? null,
    sessionId: (r[`${prefix}_session_id`] as number | null) ?? null,
    agent: (r[`${prefix}_agent`] as string | null) ?? null,
    attended: flag(r[`${prefix}_attended`]),
  };
}

/** A By's values, in the column order byColumns names. */
export const byValues = (by: By) => [by.kind, by.via, by.sessionId, by.agent, by.attended === null ? null : by.attended ? 1 : 0];
/** "read_by_kind = ?, read_by_via = ?, ..." for an UPDATE. */
export const bySet = (prefix: string) => ["kind", "via", "session_id", "agent", "attended"].map((c) => `${prefix}_${c} = ?`).join(", ");

export function decisionFromRow(row: unknown): Decision {
  const r = row as DecisionRow;
  const answerBy = byFrom(r, "answer_by");
  return {
    id: r.id,
    ref: decisionRef(r.id),
    name: r.name,
    nameKey: r.name_key,
    question: r.question,
    reason: r.reason,
    reasonWhy: r.reason_why,
    whatWaits: r.what_waits,
    options: JSON.parse(r.options) as DecisionOption[],
    pick: r.pick,
    pickWhy: r.pick_why,
    files: JSON.parse(r.files) as string[],
    taskId: r.task_id,
    askedBy: byFrom(r, "asked_by")!,
    askerKey: r.asker_key,
    unwatched: r.unwatched === 1,
    state: r.state,
    askedAt: r.asked_at,
    wordsAt: r.words_at,
    touchedAt: r.touched_at,
    answer:
      r.answer_at === null || answerBy === null
        ? null
        : {
            option: r.answer_option,
            words: r.answer_words ?? "",
            at: r.answer_at,
            by: answerBy,
            through: r.answer_through === "session" ? "session" : "window",
            readAt: r.read_at,
            readBy: byFrom(r, "read_by"),
          },
    closedAt: r.closed_at,
    closedBy: byFrom(r, "closed_by"),
    closedHow: r.closed_how,
    closedWhy: r.closed_why,
  };
}

/** How many times its words were replaced: kept for the cap, not part of a Decision. */
const replacesOf = (db: DatabaseSync, id: DecisionId) => (db.prepare("SELECT replaces FROM decisions WHERE id = ?").get(id) as { replaces: number }).replaces;

/** The decision, or null. */
export function findDecision(db: DatabaseSync, id: DecisionId): Decision | null {
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const row = db.prepare("SELECT * FROM decisions WHERE id = ?").get(id);
  return row === undefined ? null : decisionFromRow(row);
}

/** The decision, or StoreError "not_found". */
export function readDecisionRow(db: DatabaseSync, id: DecisionId): Decision {
  const d = findDecision(db, id);
  if (d === null) throw new StoreError("not_found", `There is no decision ${Number.isSafeInteger(id) && id > 0 ? decisionRef(id) : String(id)}.`);
  return d;
}

export function decisionTrailOf(db: DatabaseSync, id: DecisionId): DecisionTrailEntry[] {
  return db
    .prepare("SELECT * FROM decision_trail WHERE decision_id = ? ORDER BY id")
    .all(id)
    .map((row) => {
      const r = row as DecisionRow & { decision_id: number; at: string; kind: DecisionTrailKind; text: string };
      return { id: r.id, decisionId: r.decision_id, at: r.at, by: byFrom(r, "by")!, kind: r.kind, text: r.text };
    });
}

/**
 * Adds a line to a decision's trail. The only way its lines are written.
 * `key` is the session's key (sessionKeyOf) for an agent's line, kept so no
 * process that asked, replaced or confirmed it records the person's answer
 * (Batch 37).
 */
export function addDecisionTrail(db: DatabaseSync, id: DecisionId, at: Moment, by: By, kind: DecisionTrailKind, text: string, key: string | null = null): void {
  db.prepare(
    `INSERT INTO decision_trail (decision_id, at, by_kind, by_via, by_session_id, by_agent, by_attended, kind, text, by_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, at, ...byValues(by), kind, text, key);
}

// Time.

/** How many whole days an open decision has gone with no ask, replace or confirm, once that is LIMITS.decisionStaleDays or more. Null otherwise. */
export function notConfirmedDays(d: Pick<Decision, "state" | "touchedAt">, now: Moment): number | null {
  if (d.state !== "open") return null;
  const days = Math.floor((Date.parse(now) - Date.parse(d.touchedAt)) / DAY_MS);
  return days >= input.LIMITS.decisionStaleDays ? days : null;
}

/** The first moment still inside "Closed this week" at `now`. */
export const closedSince = (now: Moment) => new Date(Date.parse(now) - input.LIMITS.decisionClosedDays * DAY_MS).toISOString();

// The words, checked.

interface Words {
  question: string;
  reason: DecisionReason;
  reasonWhy: string;
  whatWaits: string;
  options: DecisionOption[];
  pick: number;
  pickWhy: string;
  files: string[];
}

const WORD_FIELDS = ["question", "reason", "reasonWhy", "whatWaits", "options", "pick", "pickWhy", "files"];

function reasonOf(value: unknown): DecisionReason {
  if (typeof value !== "string" || !(DECISION_REASONS as readonly string[]).includes(value)) {
    throw invalid(`A decision's reason must be one of: ${DECISION_REASONS.join(", ")}.`);
  }
  return value as DecisionReason;
}

/** Every part but the name and task, checked and capped. Every one is required but the files. */
function wordsOf(fields: Record<string, unknown>): Words {
  const options = fields.options;
  if (!Array.isArray(options) || options.length < 2 || options.length > 3) throw invalid("A decision needs two or three options, each a name, what it means and what it changes.");
  const pick = fields.pick;
  if (typeof pick !== "number" || !Number.isInteger(pick) || pick < 0 || pick >= options.length) {
    throw invalid(`A decision's pick must name one of its ${options.length} options.`);
  }
  return {
    question: input.decisionQuestion(fields.question),
    reason: reasonOf(fields.reason),
    reasonWhy: input.decisionReasonWhy(fields.reasonWhy),
    whatWaits: input.decisionWhatWaits(fields.whatWaits),
    options: options.map((o, i) => input.decisionOption(o, i + 1)),
    pick,
    pickWhy: input.decisionPickWhy(fields.pickWhy),
    files: input.decisionFiles(fields.files),
  };
}

function taskOf(value: unknown): TaskId | null {
  if (value === undefined || value === null) return null;
  const id = typeof value === "number" ? (Number.isSafeInteger(value) && value > 0 ? value : null) : typeof value === "string" ? parseTaskRef(value) : null;
  if (id === null) throw invalid(`"${String(value)}" isn't a task id. Ids look like T-5.`);
  return id;
}

/** A decision's words as one plain block, without its answer: what the trail keeps when they are replaced. */
function wordsBlock(w: Words): string {
  const lines = [
    `Question: ${w.question}`,
    `Why it's the person's call: ${REASON_WORDS[w.reason].shown}. ${w.reasonWhy}`,
    `What waits: ${w.whatWaits}`,
    "Options:",
    ...w.options.map((o, i) => `${i + 1}. ${o.name}${i === w.pick ? " (the pick)" : ""}. Means: ${o.means} Changes: ${o.changes}`),
    `The pick: ${w.pick + 1}, because ${w.pickWhy}`,
  ];
  if (w.files.length > 0) lines.push(`Files: ${w.files.join(", ")}`);
  return lines.join("\n");
}

// A started session's line on its own task.

/**
 * One line on the task a started session was started for, with no words of
 * the decision: a run nobody watched counts it in its 100 writes. When the
 * decision names that task and nobody watches the run, it is a change by
 * that run, so Start fences the task (store.changedByRun).
 */
function lineOnItsTask(db: DatabaseSync, actor: Actor, d: Pick<Decision, "taskId">, at: Moment, text: string): void {
  if (actor.kind !== "started session") return;
  const own = actor.session.taskId;
  const changes = unwatched(actor) && d.taskId === own;
  addTrail(db, own, at, byOf(actor), changes ? "changed" : "note", text);
}

/**
 * Who did it, as kept on the decision: byOf, with the mark kept too. A
 * session the person started that carries the mark has no record of its own, so
 * its By would read as a session they watch; it says nobody watched instead
 * (attended false, as a hand-off's), on every decision write (B36-S5).
 */
function byOfCaller(c: DecisionCaller): By {
  const by = byOf(c.actor);
  return by.kind === "own session" && c.marked ? { ...by, attended: false } : by;
}

/** "the decision D-7", with "about this task" when it names the session's own task. */
const aboutWords = (actor: Actor, d: Pick<Decision, "ref" | "taskId">) =>
  actor.kind === "started session" && d.taskId === actor.session.taskId ? `${d.ref}, a decision about this task` : `${d.ref}, a decision`;

// The caps.

function count(db: DatabaseSync, where: string, ...params: (string | number)[]): number {
  return (db.prepare(`SELECT count(*) AS n FROM decisions WHERE state = 'open'${where ? ` AND ${where}` : ""}`).get(...params) as { n: number }).n;
}

/** Refuses past any cap, with words that tell the agent not to make the call itself. Inside a transaction. */
function withinCaps(db: DatabaseSync, c: DecisionCaller, name: string, nameKey: string): void {
  const handoff = unwatched(c.actor);
  const perSession = handoff ? input.LIMITS.decisionsPerHandoff : input.LIMITS.decisionsPerSession;
  const cap = (why: string) => refused(`${why} ${DECISION_CAP_WORDS}`);
  if (count(db, "asker_key = ?", c.key) >= perSession) {
    throw cap(
      handoff
        ? `A run nobody watches may have ${perSession === 1 ? "one decision" : `${perSession} decisions`} waiting for the person, and this one has.`
        : `This session has ${perSession} decisions waiting for the person's answer, the most one session may have.`,
    );
  }
  // Asked in all, withdrawn and closed ones too: a hand-off may ask one, any other session LIMITS.decisionsAskedPerSession.
  const most = handoff ? input.LIMITS.decisionsPerHandoff : input.LIMITS.decisionsAskedPerSession;
  const asked = (db.prepare("SELECT count(*) AS n FROM decisions WHERE asker_key = ?").get(c.key) as { n: number }).n;
  if (asked >= most) {
    throw cap(
      handoff
        ? `A run nobody watches may ask ${most === 1 ? "one decision" : `${most} decisions`} in all, and this one has.`
        : `This session has asked ${most} decisions, the most one session may ask, withdrawn ones included.`,
    );
  }
  if (count(db, "name_key = ?", nameKey) >= input.LIMITS.decisionsPerName) {
    throw cap(`"${name}" has ${input.LIMITS.decisionsPerName} decisions waiting for the person's answer, the most one name may have.`);
  }
  if (count(db, "") >= input.LIMITS.decisionsInAll) {
    throw cap(`${input.LIMITS.decisionsInAll} decisions are waiting for the person's answer, the most there may be.`);
  }
}

/** The names in use, each once as first given: those still open or answered, or closed in the last week. At most LIMITS.decisionNamesShown. */
function namesInUse(db: DatabaseSync, now: Moment, but: string): string[] {
  const rows = db
    .prepare(
      `SELECT name, name_key FROM decisions WHERE name_key != ? AND (state != 'closed' OR closed_at >= ?) ORDER BY id`,
    )
    .all(but, closedSince(now)) as { name: string; name_key: string }[];
  const seen = new Map<string, string>();
  for (const r of rows) if (!seen.has(r.name_key)) seen.set(r.name_key, r.name);
  return [...seen.values()].slice(0, input.LIMITS.decisionNamesShown);
}

// The doors, for the connector.

/**
 * Ask the person a decision. Returns it, and for a name no decision had
 * before, the names in use (only to a session that may list every decision;
 * null otherwise).
 */
export function askDecision(store: Store, actor: Actor, key: string | null, nobodyWatching: boolean, given: unknown): { decision: Decision; namesInUse: string[] | null } {
  const c = callerOf(actor, key, nobodyWatching);
  allow(c, "ask", null, null);
  const fields = input.onlyFields(given, ["name", ...WORD_FIELDS, "task"], "A decision") as Partial<NewDecision> & Record<string, unknown>;
  const { name, key: nameKey } = input.decisionName(fields.name);
  const words = wordsOf(fields);
  const taskId = taskOf(fields.task);
  return withFile(store, (db) =>
    immediate(db, () => {
      const at = store.now();
      if (taskId !== null) {
        const task = readTask(db, taskId);
        const why = refusal(actor, "change", task);
        if (why !== null) throw refused(`A decision can name only a task this session may change. ${why}`);
      }
      withinCaps(db, c, name, nameKey);
      withinRunLimit(db, actor, false);
      const fresh = db.prepare("SELECT 1 FROM decisions WHERE name_key = ? LIMIT 1").get(nameKey) === undefined;
      // Who asked keeps byOf: its mark is the decision's own unwatched flag, which every asker's words read.
      const by = byOfCaller(c);
      const made = db
        .prepare(
          `INSERT INTO decisions (name, name_key, question, reason, reason_why, what_waits, options, pick, pick_why, files, task_id,
             asked_by_kind, asked_by_via, asked_by_session_id, asked_by_agent, asked_by_attended, asker_key, unwatched, state, asked_at, words_at, touched_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
        )
        .run(
          name,
          nameKey,
          words.question,
          words.reason,
          words.reasonWhy,
          words.whatWaits,
          JSON.stringify(words.options),
          words.pick,
          words.pickWhy,
          JSON.stringify(words.files),
          taskId,
          ...byValues(byOf(actor)),
          c.key,
          decisionUnwatched(c) ? 1 : 0,
          at,
          at,
          at,
        );
      const id = Number(made.lastInsertRowid);
      addDecisionTrail(db, id, at, by, "asked", "Asked it.", c.key);
      const decision = readDecisionRow(db, id);
      lineOnItsTask(db, actor, decision, at, `Asked you ${aboutWords(actor, decision)}. It waits for your answer in the Decisions tab.`);
      return { decision, namesInUse: fresh && seesAllDecisions(c) ? namesInUse(db, at, nameKey) : null };
    }),
  );
}

/** At most this many decisions in one listing: open ones are capped at 15, so only old answered ones nobody closed could pass it. */
const LISTED = 200;

/**
 * Decisions for a name (or every one this session may see): open and
 * answered ones, then those closed in the last week, each with its block.
 * Listing by name marks each answer read, once, on its trail; so does any
 * listing by a session Brega started, which only ever sees its own and its
 * task's. A session that lists everything marks nothing.
 */
export function listDecisions(store: Store, actor: Actor, key: string | null, nobodyWatching: boolean, filter: DecisionFilter): DecisionListing {
  const c = callerOf(actor, key, nobodyWatching);
  const fields = input.onlyFields(filter ?? {}, ["name"], "A list of decisions");
  const named = fields.name === undefined || fields.name === null ? null : input.decisionName(fields.name).key;
  if (named === null) allow(c, "list_all", null, null);
  const marks = named !== null || actor.kind === "started session";
  const read = (db: DatabaseSync, at: Moment): Decision[] => {
    const where = ["(state != 'closed' OR closed_at >= ?)"];
    const params: (string | number)[] = [closedSince(at)];
    if (named !== null) {
      where.push("name_key = ?");
      params.push(named);
    }
    if (actor.kind === "started session") {
      where.push("(asker_key = ? OR task_id = ?)");
      params.push(c.key, actor.session.taskId);
    }
    const order = "CASE state WHEN 'open' THEN 0 WHEN 'answered' THEN 1 ELSE 2 END, CASE state WHEN 'open' THEN asked_at WHEN 'answered' THEN answer_at END, closed_at DESC, id";
    return db
      .prepare(`SELECT * FROM decisions WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ${LISTED}`)
      .all(...params)
      .map(decisionFromRow)
      .filter((d) => decisionInScope(c, d, named));
  };
  return withFile(store, (db) => {
    const at = store.now();
    let found = waitingTurn(() => read(db, at));
    if (marks && found.some((d) => d.answer !== null && d.answer.readAt === null)) {
      found = immediate(db, () => {
        const now = store.now();
        const by = byOfCaller(c);
        const fresh = read(db, now);
        for (const d of fresh) {
          if (d.state !== "answered" || d.answer === null || d.answer.readAt !== null) continue;
          db.prepare(`UPDATE decisions SET read_at = ?, ${bySet("read_by")} WHERE id = ? AND read_at IS NULL`).run(now, ...byValues(by), d.id);
          addDecisionTrail(db, d.id, now, by, "read", "Read the answer. It stands now.", c.key);
        }
        return read(db, now);
      });
    }
    const now = store.now();
    return {
      decisions: found,
      blocks: found.map((d) => decisionBlock(d, now)),
      toConfirm: found.filter((d) => notConfirmedDays(d, now) !== null).map((d) => d.id),
    };
  });
}

/** One decision with its trail, oldest first. Marks nothing. `name`, when given, must be the decision's. */
export function readDecision(
  store: Store,
  actor: Actor,
  key: string | null,
  nobodyWatching: boolean,
  id: DecisionId,
  name?: string | null,
): { decision: Decision; trail: DecisionTrailEntry[] } {
  const c = callerOf(actor, key, nobodyWatching);
  const named = nameGiven(name);
  return withFile(store, (db) =>
    waitingTurn(() => {
      const d = seen(db, c, "read", id, named);
      return { decision: d, trail: decisionTrailOf(db, id) };
    }),
  );
}

const nameGiven = (name: unknown) => (name === undefined || name === null ? null : input.decisionName(name).key);

/** The decision, if this caller may do `act` to it, and if `named` (when given) is its name. */
function seen(db: DatabaseSync, c: DecisionCaller, act: DecisionAct, id: DecisionId, named: string | null): Decision {
  // The same words whether it isn't there, isn't this name's, or this session can't see it.
  const unseen = new StoreError("not_found", `There is no decision ${Number.isSafeInteger(id) && id > 0 ? decisionRef(id) : String(id)} this session can see${named !== null ? " for that name" : ""}.`);
  const d = findDecision(db, id);
  if (d === null || (named !== null && d.nameKey !== named)) throw unseen;
  const no = decisionRefusal(c, act, d, named);
  if (no !== null) throw no.code === "not_found" ? unseen : refused(no.why);
  return d;
}

const stateWords = (d: Decision) =>
  d.state === "answered"
    ? `The person has answered ${d.ref}, so it can't be changed or withdrawn. Act on the answer, then close it with what was done.`
    : d.closedHow === "withdrawn"
      ? `${d.ref} was withdrawn, so it stays as it is.`
      : `${d.ref} is closed, so it stays as it is.`;

/**
 * Replace an open decision's words (only the session that asked it, while it
 * runs; the trail keeps the old words), or confirm it still stands, with why.
 */
export function changeDecision(
  store: Store,
  actor: Actor,
  key: string | null,
  nobodyWatching: boolean,
  id: DecisionId,
  change: DecisionChange,
  name?: string | null,
): Decision {
  const c = callerOf(actor, key, nobodyWatching);
  const named = nameGiven(name);
  const op = (change as { op?: unknown } | null)?.op;
  if (op !== "replace" && op !== "confirm") throw invalid(`Say how to change it: "replace" its words, or "confirm" it still stands.`);
  const words = op === "replace" ? wordsOf(input.onlyFields((change as { decision?: unknown }).decision, WORD_FIELDS, "A decision's new words")) : null;
  const why = op === "confirm" ? input.decisionCloseWhy((change as { why?: unknown }).why) : null;
  return withFile(store, (db) =>
    immediate(db, () => {
      const at = store.now();
      const d = seen(db, c, op, id, named);
      if (d.state !== "open") throw refused(stateWords(d));
      const by = byOfCaller(c);
      if (words !== null) {
        if (replacesOf(db, id) >= input.LIMITS.decisionReplaces) {
          throw refused(`${d.ref}'s words were replaced ${input.LIMITS.decisionReplaces} times, the most there may be. Withdraw it and ask again if it must change.`);
        }
        withinRunLimit(db, actor, false);
        const old = wordsBlock(d);
        db.prepare(
          `UPDATE decisions SET question = ?, reason = ?, reason_why = ?, what_waits = ?, options = ?, pick = ?, pick_why = ?, files = ?,
             words_at = ?, touched_at = ?, replaces = replaces + 1 WHERE id = ?`,
        ).run(
          words.question,
          words.reason,
          words.reasonWhy,
          words.whatWaits,
          JSON.stringify(words.options),
          words.pick,
          words.pickWhy,
          JSON.stringify(words.files),
          laterThan(at, d.wordsAt),
          at,
          id,
        );
        addDecisionTrail(db, id, at, by, "replaced", `Replaced its words. They were:\n${old}`, c.key);
        lineOnItsTask(db, actor, d, at, `Replaced the words of ${aboutWords(actor, d)} waiting for your answer.`);
        return readDecisionRow(db, id);
      }
      // A confirm writes at most one line a day for each session: the stale mark is counted in days, and
      // each session that confirms it is on its trail, so none of them records the person's answer
      // (Batch 37).
      const lastConfirm = db
        .prepare("SELECT at FROM decision_trail WHERE decision_id = ? AND kind = 'confirmed' AND by_key = ? ORDER BY id DESC LIMIT 1")
        .get(id, c.key) as { at: string } | undefined;
      const passed = lastConfirm === undefined ? Infinity : Date.parse(at) - Date.parse(lastConfirm.at);
      if (passed >= 0 && passed < DAY_MS) return d;
      withinRunLimit(db, actor, false);
      db.prepare("UPDATE decisions SET touched_at = ? WHERE id = ?").run(at, id);
      addDecisionTrail(db, id, at, by, "confirmed", why!, c.key);
      lineOnItsTask(db, actor, { taskId: null }, at, `Confirmed ${aboutWords(actor, d)} still waits for your answer.`);
      return readDecisionRow(db, id);
    }),
  );
}

/** Withdraw an open decision with the reason, or close an answered one with what was done. Closed is for good; nothing is removed. */
export function closeDecision(
  store: Store,
  actor: Actor,
  key: string | null,
  nobodyWatching: boolean,
  id: DecisionId,
  close: DecisionClose,
  name?: string | null,
): Decision {
  const c = callerOf(actor, key, nobodyWatching);
  const named = nameGiven(name);
  const how = (close as { how?: unknown } | null)?.how;
  if (how !== "withdraw" && how !== "done") throw invalid(`Say how to close it: "withdraw" an open one, or "done" once you have acted on the answer.`);
  const why = input.decisionCloseWhy((close as { why?: unknown }).why);
  return withFile(store, (db) =>
    immediate(db, () => {
      const at = store.now();
      const d = seen(db, c, how === "withdraw" ? "withdraw" : "close", id, named);
      if (how === "withdraw" && d.state !== "open") {
        throw refused(d.state === "answered" ? `The person has answered ${d.ref}. Act on the answer and close it with what was done (how: done), or say why not.` : stateWords(d));
      }
      if (how === "done" && d.state !== "answered") {
        throw refused(d.state === "open" ? `${d.ref} has no answer yet. Withdraw it if it is no longer needed.` : stateWords(d));
      }
      // Until a session reads it, the person can still change it: close only on an answer that stands (B36-S8).
      if (how === "done" && d.answer?.readAt === null) {
        throw refused(`No session has read the person's answer to ${d.ref} yet, so they can still change it. List the decisions for "${d.name}" (list_decisions) to read it as it stands, act on it, then close it.`);
      }
      withinRunLimit(db, actor, false);
      const by = byOfCaller(c);
      db.prepare(`UPDATE decisions SET state = 'closed', closed_at = ?, ${bySet("closed_by")}, closed_how = ?, closed_why = ? WHERE id = ?`).run(
        at,
        ...byValues(by),
        how === "withdraw" ? "withdrawn" : "done",
        why,
        id,
      );
      addDecisionTrail(db, id, at, by, how === "withdraw" ? "withdrawn" : "closed", why, c.key);
      lineOnItsTask(db, actor, { taskId: null }, at, how === "withdraw" ? `Withdrew ${aboutWords(actor, d)}.` : `Closed ${aboutWords(actor, d)}, with what was done.`);
      return readDecisionRow(db, id);
    }),
  );
}

// The block an agent shows as it is.

const two = (n: number) => String(n).padStart(2, "0");
const when = (m: Moment) => {
  const d = new Date(m);
  return `${input.localDay(d)} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** Who did something, as an agent reads it. */
export function byWords(by: By): string {
  switch (by.kind) {
    case "you":
      return by.via === "window" ? "the person, in the window" : by.via === "connector" ? "the person, through a session" : "the person";
    case "own session":
      // With the mark (B36-S5): one started with nobody watching, as an asker's.
      return by.attended === false ? "a session started with nobody watching" : "a session the person started";
    case "started session":
      return `${input.agentLabel(by.agent ?? "")} (S-${by.sessionId}${by.attended === false ? ", nobody watching" : ""})`;
    case "app":
      return APP_NAME;
  }
}

/** What starts each later line of the person's words in a decision's block. */
const WORDS_UNDER = "  ";

/**
 * A decision as one block of plain text, for an agent to show the person as
 * it is: the question, why it is theirs, what waits, the options and the
 * pick, who asked, and their answer, whether it was read, and how it closed.
 */
export function decisionBlock(d: Decision, now: Moment): string {
  const state =
    d.state === "open"
      ? "Open: waiting for the person's answer."
      : d.state === "answered"
        ? "Answered: act on it, then close it with what was done."
        : d.closedHow === "withdrawn"
          ? "Withdrawn."
          : "Closed: acted on.";
  const lines = [`${d.ref}, for "${d.name}". ${state}`, wordsBlock(d)];
  if (d.taskId !== null) lines.push(`Task: ${taskRef(d.taskId)}`);
  // A session with the mark has no record: its By is a session the person started, which it isn't.
  const asker = d.askedBy.kind === "own session" && d.unwatched ? "a session started with nobody watching" : byWords(d.askedBy);
  lines.push(`Asked by ${asker} on ${when(d.askedAt)}${d.unwatched ? ", from a run nobody watched" : ""}.`);
  const stale = notConfirmedDays(d, now);
  if (stale !== null) lines.push(`Not confirmed for ${stale} days: confirm it still stands (change_decision) or withdraw it (close_decision).`);
  if (d.answer !== null) {
    const a = d.answer;
    // The option by its number only, listed above, and the person's words on a line of their own: an
    // option's name can't read as their words, and no line an agent wrote starts "Their words:"
    // (B36-S4).
    const choice = a.option === null ? "thoughts only" : `option ${a.option + 1}`;
    lines.push(`The person's answer: ${choice}, on ${when(a.at)}, ${a.through === "session" ? "through a session they opened" : "in the window"}.`);
    // Each later line of the person's words indented: typed through a session, a line of them
    // can't start a line of this block, such as a second "The person's answer:" (B37-S4).
    if (a.words !== "") lines.push(`Their words: ${a.words.split("\n").join(`\n${WORDS_UNDER}`)}`);
    if (a.readAt !== null) lines.push(`Read by ${byWords(a.readBy!)} on ${when(a.readAt)}. It stands.`);
    // Only an answered one can still change: a closed one never says so (B36-S8).
    else if (d.state === "answered") lines.push("Not read yet: until a session lists this name, the person can still change it.");
  }
  if (d.state === "closed" && d.closedAt !== null) {
    lines.push(`${d.closedHow === "withdrawn" ? "Withdrawn" : "Closed"} by ${d.closedBy ? byWords(d.closedBy) : "an agent"} on ${when(d.closedAt)}: ${d.closedWhy ?? ""}`);
  }
  return lines.join("\n");
}

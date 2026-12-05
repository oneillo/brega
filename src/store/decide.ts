// His answer to a decision (Batch 36; spec, "Decisions: the calls only he
// can make"), and what the Decisions tab reads.
//
// This is its own door, kept off the Store interface and out of the agents'
// doors (decisions.ts): only the window imports it. Nothing the command line
// or the connector loads can reach this file (tests/store-doors.test.ts walks
// their imports to prove it), and no other file writes an answer (the same
// test checks) but answer-session.ts, for his answer recorded through a
// session he opened (Batch 37), which the connector alone reaches. It opens its own short connection to the store's file.
//
// The rules:
// - You answer here, in the window: an option (the pick, or another) or
//   none ("Send thoughts only"), with your words or without.
// - What you answer is what you read: the window sends back the words'
//   moment (wordsAt) it showed. If the session that asked replaced them
//   since, nothing is answered (WORDS_CHANGED), once: the window shows the new words.
// - Until an agent has read your answer, you may change it or take it back
//   (the notice's Undo), one recorded through a session too (Batch 37). Once one has, it stands (the database keeps that too).
// - If the decision names a task, that task's trail gets one line: the
//   decision's ID and your words, never the agent's.
// - An answer starts nothing, approves nothing and changes no guard.

import { byOf } from "./access.ts";
import { addTrail, immediate, waitingTurn } from "./db.ts";
import { addDecisionTrail, closedSince, decisionFromRow, decisionTrailOf, findDecision, readDecisionRow } from "./decisions.ts";
import type { Store } from "./index.ts";
import { decisionWords } from "./inputs.ts";
import { withFile } from "./reminders.ts";
import { StoreError, type Actor, type Decision, type DecisionId, type DecisionTrailEntry, type Moment } from "./types.ts";

/** Only you, in the window. */
function windowOnly(actor: Actor): void {
  if (actor.kind === "you" && actor.via === "window") return;
  throw new StoreError("not_allowed", "Only you can see and answer decisions, in the window.");
}

/** The refusal when the session that asked replaced the words after the window showed them. */
export const WORDS_CHANGED = "The agent changed this decision after you opened it, so nothing was answered. Read it again, then answer.";

/** Whether a refusal is WORDS_CHANGED: the window shows the new words and says so. */
export const wordsChanged = (e: unknown) => e instanceof StoreError && e.code === "not_allowed" && e.message === WORDS_CHANGED;

/**
 * The Decisions tab: open decisions, oldest first; and "Closed this week":
 * those you answered (counted from your answer, until an agent closes one)
 * or an agent closed, in the last LIMITS.decisionClosedDays days, newest first.
 */
export function windowDecisions(store: Store, actor: Actor): { open: Decision[]; closedThisWeek: Decision[] } {
  windowOnly(actor);
  return withFile(store, (db) =>
    waitingTurn(() => {
      const since = closedSince(store.now());
      const open = db.prepare("SELECT * FROM decisions WHERE state = 'open' ORDER BY asked_at, id").all().map(decisionFromRow);
      const closedThisWeek = db
        .prepare(
          `SELECT * FROM decisions WHERE (state = 'answered' AND answer_at >= ?) OR (state = 'closed' AND closed_at >= ?)
           ORDER BY coalesce(closed_at, answer_at) DESC, id DESC`,
        )
        .all(since, since)
        .map(decisionFromRow);
      return { open, closedThisWeek };
    }),
  );
}

/** One decision with its trail, oldest first, or null when there is none. */
export function decisionWithTrail(store: Store, actor: Actor, id: DecisionId): { decision: Decision; trail: DecisionTrailEntry[] } | null {
  windowOnly(actor);
  return withFile(store, (db) =>
    waitingTurn(() => {
      const decision = findDecision(db, id);
      return decision === null ? null : { decision, trail: decisionTrailOf(db, id) };
    }),
  );
}

/** Why an answer, a change or an Undo can't be made now, or null. */
function settled(d: Decision): string | null {
  if (d.state === "closed") {
    return d.closedHow === "withdrawn" ? `The agent withdrew ${d.ref}, so there is nothing to answer.` : `${d.ref} is closed: an agent acted on your answer.`;
  }
  if (d.answer !== null && d.answer.readAt !== null) return `An agent has read your answer to ${d.ref}, so it stands. Tell the agent instead.`;
  return null;
}

/**
 * What his choice was: "Chose 2." or "Sent thoughts only.", the option by its
 * number only, so an option's name can't read as his words (B36-S4).
 */
function choiceWords(option: number | null): string {
  return option === null ? "Sent thoughts only." : `Chose ${option + 1}.`;
}

/**
 * Answer an open decision, or change the answer to one no agent has read
 * yet ("Change my answer"). `seenWordsAt` is the decision's wordsAt as the
 * window showed it: if the words were replaced since, nothing is answered
 * (WORDS_CHANGED).
 */
export function answerDecision(store: Store, actor: Actor, id: DecisionId, answer: { option: number | null; words: string }, seenWordsAt: Moment): Decision {
  windowOnly(actor);
  const words = decisionWords(answer?.words);
  const option = answer?.option ?? null;
  return withFile(store, (db) =>
    immediate(db, () => {
      const d = readDecisionRow(db, id);
      const no = settled(d);
      if (no !== null) throw new StoreError("not_allowed", no);
      if (d.wordsAt !== seenWordsAt) throw new StoreError("not_allowed", WORDS_CHANGED);
      if (option !== null && (!Number.isInteger(option) || option < 0 || option >= d.options.length)) {
        throw new StoreError("invalid", `${d.ref} has ${d.options.length} options.`);
      }
      if (option === null && words === "") throw new StoreError("invalid", "Write your thoughts, or choose an option.");
      const at = store.now();
      const by = byOf(actor);
      const changing = d.state === "answered";
      db.prepare(
        "UPDATE decisions SET state = 'answered', answer_option = ?, answer_words = ?, answer_at = ?, answer_by_kind = ?, answer_by_via = ?, answer_through = NULL, answer_key = NULL WHERE id = ?",
      ).run(option, words, at, by.kind, by.via, id);
      // His words on a line of their own, after a label no agent's words come before.
      const line = `${choiceWords(option)}${words === "" ? "" : `\nYour words: ${words}`}`;
      addDecisionTrail(db, id, at, by, changing ? "answer_changed" : "answered", line);
      if (d.taskId !== null) {
        const lead = changing ? `Changed the answer to ${d.ref}` : `Answered ${d.ref}`;
        addTrail(db, d.taskId, at, by, "note", words === "" ? `${lead}.` : `${lead}: ${words}`);
      }
      return readDecisionRow(db, id);
    }),
  );
}

/** The notice's Undo: an answered decision no agent has read goes back to open. */
export function undoAnswer(store: Store, actor: Actor, id: DecisionId): Decision {
  windowOnly(actor);
  return withFile(store, (db) =>
    immediate(db, () => {
      const d = readDecisionRow(db, id);
      const no = settled(d);
      if (no !== null) throw new StoreError("not_allowed", no);
      if (d.state !== "answered") throw new StoreError("invalid", `${d.ref} has no answer to take back.`);
      const at = store.now();
      const by = byOf(actor);
      db.prepare("UPDATE decisions SET state = 'open', answer_option = NULL, answer_words = NULL, answer_at = NULL, answer_by_kind = NULL, answer_by_via = NULL, answer_through = NULL, answer_key = NULL WHERE id = ?").run(id);
      addDecisionTrail(db, id, at, by, "answer_undone", "Took back the answer.");
      if (d.taskId !== null) addTrail(db, d.taskId, at, by, "note", `Took back the answer to ${d.ref}.`);
      return readDecisionRow(db, id);
    }),
  );
}

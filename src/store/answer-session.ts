// The person's answer, recorded through a session they opened themselves (Batch
// 37; spec, "Decisions", the phone part; the plan's "On your phone", line 10).
// The person asks a session in Rex what waits, and answers in its chat: the
// session records their choice and their words as they typed them.
//
// The window's door (decide.ts) stays the window's: nothing here reaches it,
// and nothing the window or the command line loads reaches this file
// (tests/store-doors.test.ts). Only the connector's answer_decision calls it.
//
// The rules, kept here whoever calls, and the file keeps the same ones
// (db.ts, step 12):
// - Only a session the person opened themselves, through the connector, with no
//   mark. Never a session Brega started (Start or a hand-off), never one with
//   the mark (TASKS_NOBODY_WATCHING, any value), never the command line.
// - Never the connector process that asked, replaced or confirmed it.
// - Never for "Deletes your data", "Loosens a guard" or "New access to your
//   accounts": those are answered in the window only.
// - What the person answers is what the session showed: `seenWordsAt` is the
//   decision's words' moment when this process last listed or read it. If
//   the words were replaced since, nothing is answered, once (the connector
//   then shows the new words).
// - Only an open decision. "Change my answer" stays the window's, and works
//   on this answer as on one given there. Undo is only on the notice after
//   the person's own click, so an answer recorded here has none (B37-S3).
// - Who answered, the row, the trail and what agents read say "through a
//   session". If it names a task, that task's trail gets one line: the
//   decision's ID and the person's words, never the agent's.
// - An answer starts nothing, approves nothing and changes no guard.

import { APP_NAME } from "../name.ts";
import { decisionAgent } from "./access.ts";
import { addTrail, immediate } from "./db.ts";
import { addDecisionTrail, decisionBlock, findDecision, readDecisionRow } from "./decisions.ts";
import type { Store } from "./index.ts";
import { decisionWords } from "./inputs.ts";
import { sessionKeyOf, withFile } from "./reminders.ts";
import { decisionRef, StoreError, type Actor, type By, type Decision, type DecisionId, type DecisionReason, type Moment } from "./types.ts";

/** The reasons the person answers only in the window. */
export const WINDOW_ONLY_REASONS: readonly DecisionReason[] = ["deletes_data", "loosens_guard", "account_access"];

const refused = (message: string) => new StoreError("not_allowed", message);

/** The refusal when the words were replaced since this session last listed or read the decision. Starts so the connector knows it. */
export const SESSION_WORDS_CHANGED = "The session that asked replaced this decision's words since you last showed it, so nothing was recorded.";

/** Who recorded it, as the trails keep it: the person, through a session (the connector). */
const THROUGH_A_SESSION: By = { kind: "you", via: "connector", sessionId: null, agent: null, attended: null };

/**
 * Record the person's answer to an open decision, through a session they
 * opened: an option by its place (0, 1 or 2) or none, and their words as they
 * typed them. `seenWordsAt` is the decision's wordsAt when this connector
 * process last listed or read it, or null if it never did.
 */
export function answerThroughSession(
  store: Store,
  actor: Actor,
  key: string | null,
  nobodyWatching: boolean,
  id: DecisionId,
  answer: { option: number | null; words: unknown },
  seenWordsAt: Moment | null,
): { decision: Decision; block: string } {
  if (!decisionAgent(actor)) {
    throw refused(`Only a session the person opened themselves records their answer, through the tasks connector. They answer in ${APP_NAME}'s Decisions tab.`);
  }
  if (actor.kind !== "own session") {
    throw refused(`This session was started from the app, so it can't record the person's answer. They answer in ${APP_NAME}'s Decisions tab.`);
  }
  if (nobodyWatching === true) {
    throw refused(`This session was started with nobody watching, so it can't record the person's answer. They answer in ${APP_NAME}'s Decisions tab.`);
  }
  const own = sessionKeyOf(actor, key);
  const words = decisionWords(answer?.words);
  const option = answer?.option ?? null;
  return withFile(store, (db) =>
    immediate(db, () => {
      const d = findDecision(db, id);
      if (d === null) throw new StoreError("not_found", `There is no decision ${Number.isSafeInteger(id) && id > 0 ? decisionRef(id) : String(id)}.`);
      if (d.state === "closed") throw refused(d.closedHow === "withdrawn" ? `${d.ref} was withdrawn, so there is nothing to answer.` : `${d.ref} is closed.`);
      if (d.state === "answered") {
        throw refused(`The person has already answered ${d.ref}. Until an agent reads it, they can change it with "Change my answer" in ${APP_NAME}'s Decisions tab; a session can't.`);
      }
      if (WINDOW_ONLY_REASONS.includes(d.reason)) {
        throw refused(`${d.ref} is about their data, a guard or access to their accounts, so the person answers it only in ${APP_NAME}'s Decisions tab, on the Mac.`);
      }
      const touched = db
        .prepare("SELECT 1 FROM decision_trail WHERE decision_id = ? AND by_key = ? AND kind IN ('asked', 'replaced', 'confirmed') LIMIT 1")
        .get(id, own);
      if (d.askerKey === own || touched !== undefined) {
        throw refused(`This session asked, replaced or confirmed ${d.ref}, so it can't record the answer. The person answers it in ${APP_NAME}'s Decisions tab, or in another session they open.`);
      }
      if (seenWordsAt === null) {
        throw refused(`Show the person ${d.ref} first, as list_decisions gives it, word for word. Then record only what they answer.`);
      }
      if (seenWordsAt !== d.wordsAt) throw refused(`${SESSION_WORDS_CHANGED} Show the person the new words below, word for word, and ask again.`);
      if (option !== null && (!Number.isInteger(option) || option < 0 || option >= d.options.length)) {
        throw new StoreError("invalid", `${d.ref} has ${d.options.length} options.`);
      }
      if (option === null && words === "") throw new StoreError("invalid", "Give the option the person chose, or their words, or both.");
      const at = store.now();
      db.prepare(
        `UPDATE decisions SET state = 'answered', answer_option = ?, answer_words = ?, answer_at = ?, answer_by_kind = 'you', answer_by_via = NULL,
           answer_through = 'session', answer_key = ? WHERE id = ? AND state = 'open'`,
      ).run(option, words, at, own, id);
      // The person's words on a line of their own, after a label no agent's words come before.
      const choice = option === null ? "Sent thoughts only, through a session." : `Chose ${option + 1}, through a session.`;
      addDecisionTrail(db, id, at, THROUGH_A_SESSION, "answered", `${choice}${words === "" ? "" : `\nYour words: ${words}`}`, own);
      if (d.taskId !== null) {
        const lead = `Answered ${d.ref} through a session`;
        addTrail(db, d.taskId, at, THROUGH_A_SESSION, "note", words === "" ? `${lead}.` : `${lead}: ${words}`);
      }
      const decision = readDecisionRow(db, id);
      return { decision, block: decisionBlock(decision, at) };
    }),
  );
}

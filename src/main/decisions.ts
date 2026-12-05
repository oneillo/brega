// The main process's side of the Decisions tab (Batch 36; spec, "Decisions:
// the calls only he can make"). It reads decisions only through the window's
// own door, src/store/decide.ts, as you in the window, and builds what the
// tab shows: the open ones grouped by name, "Closed this week", one decision
// opened with its files and trail. It sends his answer, "Change my answer"
// and the notice's Undo through the same door.
//
// Nothing here approves a task, changes a guard or starts a session: an
// answer is kept on the decision (and the store notes it on its task's
// trail), and that is all.
//
// Node only (no Electron), so the tests run it in plain Node.
import { answerDecision, decisionWithTrail, undoAnswer, windowDecisions, WORDS_CHANGED, wordsChanged } from "../store/decide.ts";
import { notConfirmedDays as storeNotConfirmed } from "../store/decisions.ts";
import { StoreError, type Actor, type By, type Decision, type Store } from "../store/index.ts";
import { agentName, RUN_NOBODY_WATCHED } from "../renderer/lists/words.ts";
import type { ActionResult, DecisionDetail, DecisionGroup, DecisionRow } from "../window/contract.ts";
import { decisionFiles, type LinkPlaces, linkPlaces } from "./links.ts";
import { forWindow } from "./said.ts";
import { isId, YOU } from "./you.ts";

/**
 * Who asked or closed, as he reads it: an agent's name only for a session
 * Brega started; "Your session" for one it didn't, as Review does: Brega
 * can't know which agent ran there. "You" for his own answer. One with the
 * mark is "A run nobody watched", as its row says (B36-S5).
 */
export function whoWords(by: By): string {
  if (by.kind === "you") return "You";
  if (by.kind === "started session" && by.agent) return agentName(by.agent);
  return by.kind === "own session" && by.attended === false ? RUN_NOBODY_WATCHED : "Your session";
}

/** Open, with no ask, replace or confirm for LIMITS.decisionStaleDays or more: how many whole days (the store's count). Null otherwise. */
export const notConfirmedDays = (decision: Pick<Decision, "state" | "touchedAt">, now: Date): number | null => storeNotConfirmed(decision, now.toISOString());

/** When it left the open list: his answer's moment while it is only answered, else when an agent closed it. */
const closedMoment = (d: Decision): string => (d.state === "answered" ? (d.answer?.at ?? d.askedAt) : (d.closedAt ?? d.askedAt));

/** A decision as a row on the tab. */
export function decisionRow(d: Decision, now: Date): DecisionRow {
  const row: DecisionRow = {
    id: d.id,
    ref: d.ref,
    name: d.name,
    question: d.question,
    reason: d.reason,
    askedBy: whoWords(d.askedBy),
    agent: d.askedBy.kind === "started session" ? d.askedBy.agent : null,
    unwatched: d.unwatched,
    askedAt: d.askedAt,
    notConfirmedDays: notConfirmedDays(d, now),
    state: d.state,
  };
  if (d.state === "open") return row;
  if (d.answer) {
    const option = d.answer.option;
    row.answer = { option, optionName: option === null ? null : (d.options[option]?.name ?? null), wasPick: option !== null && option === d.pick, read: d.answer.readAt !== null };
    // Recorded through a session he opened (Batch 37): the row says so.
    if (d.answer.through === "session") row.answer.through = "session";
  }
  if (d.state === "answered") return { ...row, closedBy: "You", closedAt: closedMoment(d), closedHow: "answered", closedWhy: null };
  return { ...row, closedBy: d.closedBy ? whoWords(d.closedBy) : row.askedBy, closedAt: closedMoment(d), closedHow: d.closedHow ?? "done", closedWhy: d.closedWhy };
}

/**
 * The tab's two parts, from the window's door: the open decisions by name,
 * each group oldest first and the group with the oldest decision first; and
 * the answered, done and withdrawn ones of the last week, newest first. The
 * count on the tab is the open ones: those that wait for his answer.
 */
export function decisionsTab(store: Store, actor: Actor, now: Date): { count: number; groups: DecisionGroup[]; closed: DecisionRow[] } {
  const { open, closedThisWeek } = windowDecisions(store, actor);
  const waiting = open.filter((d) => d.state === "open");
  // An answered one is "closed" to him: it left the open list for the closed line.
  const seen = new Set<number>();
  const closed = [...open.filter((d) => d.state !== "open"), ...closedThisWeek].filter((d) => !seen.has(d.id) && seen.add(d.id));
  const byAsked = (a: Decision, b: Decision) => (a.askedAt < b.askedAt ? -1 : a.askedAt > b.askedAt ? 1 : a.id - b.id);
  const groups = new Map<string, Decision[]>();
  for (const d of [...waiting].sort(byAsked)) {
    const rows = groups.get(d.nameKey);
    if (rows) rows.push(d);
    else groups.set(d.nameKey, [d]);
  }
  // Each group's rows are oldest first, so the groups come in the order of their first row.
  const shaped = [...groups].map(([key, rows]) => ({ name: rows[0]!.name, key, rows: rows.map((d) => decisionRow(d, now)) }));
  const newest = (a: Decision, b: Decision) => (closedMoment(a) < closedMoment(b) ? 1 : closedMoment(a) > closedMoment(b) ? -1 : b.id - a.id);
  return { count: waiting.length, groups: shaped, closed: closed.sort(newest).map((d) => decisionRow(d, now)) };
}

/** The count on the tab, for every view. */
export function decisionCount(store: Store, actor: Actor): number {
  return windowDecisions(store, actor).open.filter((d) => d.state === "open").length;
}

/** One decision opened: all of it, its trail, its files as buttons (none from a run nobody watched), the task it names. Null if there is none. */
export function decisionDetail(store: Store, id: unknown, now: Date, places: LinkPlaces = linkPlaces()): DecisionDetail | null {
  if (!isId(id)) return null;
  const found = decisionWithTrail(store, YOU, id);
  if (!found) return null;
  const { decision, trail } = found;
  let taskTitle: string | null = null;
  if (decision.taskId !== null) {
    try {
      taskTitle = store.getTask(YOU, decision.taskId).title;
    } catch (e) {
      // Gone or unreadable: the opened view names none.
      if (!(e instanceof StoreError)) throw e;
    }
  }
  return {
    decision,
    askedBy: whoWords(decision.askedBy),
    trail,
    files: decisionFiles(decision, places),
    taskTitle,
    canChangeAnswer: decision.state === "answered" && decision.answer !== null && decision.answer.readAt === null,
    notConfirmedDays: notConfirmedDays(decision, now),
  };
}

/** Said when his click came after the decision's words were replaced: nothing was answered (the store's words). */
export { WORDS_CHANGED };

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const refuse = (message: string): ActionResult => ({ ok: false, code: "invalid", message });

/**
 * His answer, "Change my answer", or the notice's Undo, as the window sent
 * it: checked here, and again by the store. An answer whose words were
 * replaced since the window showed them is refused, once, with `changed`.
 */
export function decide(store: Store, action: unknown): ActionResult {
  if (!record(action) || !isId(action.id)) return refuse("That isn't a decision.");
  const id = action.id;
  try {
    if (action.op === "undo-answer") {
      undoAnswer(store, YOU, id);
      return { ok: true };
    }
    if (action.op !== "answer") return refuse("That isn't something the window can do with a decision.");
    const option = action.option;
    if (option !== null && !(typeof option === "number" && Number.isInteger(option) && option >= 0)) return refuse("That isn't one of its options.");
    if (typeof action.words !== "string" || typeof action.seen !== "string") return refuse("That isn't an answer.");
    const now = decisionWithTrail(store, YOU, id);
    if (!now) return refuse("That decision isn't there any more.");
    if (option !== null && option >= now.decision.options.length) return refuse("That isn't one of its options.");
    answerDecision(store, YOU, id, { option, words: action.words }, action.seen);
    return { ok: true };
  } catch (e) {
    if (!(e instanceof StoreError)) {
      console.error(e);
      return { ok: false, code: "failed", message: "Something went wrong, and nothing was changed." };
    }
    // Its words were replaced since the window showed them: refused once, and the window shows the new ones.
    if (wordsChanged(e)) return { ok: false, code: e.code, message: WORDS_CHANGED, changed: true };
    return { ok: false, code: e.code, message: forWindow(store, e.message, e.code) };
  }
}

// The words the Decisions tab uses (Batch 36; spec, "Decisions").
// Plain functions with no page, so the tests read them without the window.
// Nothing here is an agent's words: those go in as they are, as text.
import { REASON_WORDS, type DecisionReason, type Moment } from "../../store/types.ts";
import type { DecisionRow } from "../../window/contract.ts";
import { named } from "../../window/words.ts";
import { RUN_NOBODY_WATCHED } from "../lists/words.ts";

/** The tab's name. */
export const DECISIONS_TAB = "Decisions";

/** The tab, read with its count: "Decisions, 2 to answer". */
export const decisionsTabName = (n: number) => (n > 0 ? `${DECISIONS_TAB}, ${n} to answer` : DECISIONS_TAB);

/** A count of decisions, read: "1 decision", "3 decisions". */
export const decisionCount = (n: number) => `${n} ${n === 1 ? "decision" : "decisions"}`;

/** The heading over the answered, done and withdrawn ones of the last week. */
export const CLOSED_THIS_WEEK = "Closed this week";

/** An empty tab: what it says, and what will ever arrive here. */
export const EMPTY_DECISIONS = "No decisions wait for you.";
export const DECISIONS_HOLD = "When an agent reaches a call only you can make, it asks here, with its options and its pick.";

/** A reason as you read it. */
export const reasonWords = (reason: DecisionReason) => REASON_WORDS[reason]?.shown ?? "A real trade-off";

/** An option's number: 1, 2, 3, as its trail, agents and your phone name it (B40-7). */
export const optionNumber = (place: number) => String(place + 1);

/** "Not confirmed for 9 days". */
export const notConfirmedWords = (days: number) => `Not confirmed for ${days} ${days === 1 ? "day" : "days"}`;

/** On a row, and over its words when opened: a run nobody watched asked it. */
export const NOBODY_WATCHED = "Asked by a run nobody watched";

/** Who, inside a sentence: "your session" and "a run nobody watched" in small letters; an agent's name as it is. */
const inSentence = (who: string) => (who === "Your session" || who === RUN_NOBODY_WATCHED ? who[0]!.toLowerCase() + who.slice(1) : who);

/** How long ago, on a row: "Just now", "12 min", "3 hours", "1 day", "9 days". */
export function ageWords(moment: Moment, now: Date): string {
  const ms = now.getTime() - Date.parse(moment);
  if (!Number.isFinite(ms) || ms < 60_000) return "Just now";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"}`;
}

/** The same, read in a sentence: "3 hours ago", "just now". */
export const agoWords = (moment: Moment, now: Date) => {
  const age = ageWords(moment, now);
  return age === "Just now" ? "just now" : `${age} ago`;
};

/** Your answer, in a few words: "OK: 1. Buy it now", "Chose: 2. Wait for the sale", "Thoughts only". */
export function answerWords(answer: { option: number | null; optionName: string | null; wasPick: boolean }): string {
  if (answer.option === null) return "Thoughts only";
  const name = answer.optionName === null ? "" : ` ${answer.optionName}`;
  return `${answer.wasPick ? "OK" : "Chose"}: ${optionNumber(answer.option)}.${name}`;
}

/** How an answer came when a session you opened recorded it from your words in its chat (Batch 37). */
export const THROUGH_A_SESSION = "through a session";

/** Under a closed row's question: who closed it and why, and for your answer, whether an agent has read it yet. */
export function closedLine(row: DecisionRow): string {
  if (row.closedHow === "answered" || (row.answer && row.closedHow !== "withdrawn" && row.closedHow !== "done")) {
    const a = row.answer;
    const said = !a ? "You answered" : a.option === null ? "You sent your thoughts" : a.wasPick ? `You said OK: ${a.optionName ?? optionNumber(a.option)}` : `You chose: ${a.optionName ?? optionNumber(a.option)}`;
    return `${said}${a?.through === "session" ? `, ${THROUGH_A_SESSION}` : ""} · ${a?.read ? "read" : "not read yet"}`;
  }
  const who = inSentence(row.closedBy ?? row.askedBy);
  const how = row.closedHow === "withdrawn" ? "Withdrawn" : "Done";
  return row.closedWhy ? `${how} by ${who}: ${row.closedWhy}` : `${how} by ${who}`;
}

/** Under an open row's question: why it is your call, and what more to know. */
export function openLine(row: DecisionRow): string {
  const parts = [reasonWords(row.reason)];
  if (row.notConfirmedDays !== null) parts.push(notConfirmedWords(row.notConfirmedDays).replace(/^N/, "n"));
  if (row.unwatched) parts.push(NOBODY_WATCHED.replace(/^A/, "a"));
  return parts.join(" · ");
}

/** A row, as VoiceOver reads it: the question, who asked and when, and the line under it. */
export function decisionRowName(row: DecisionRow, now: Date): string {
  const question = row.question.trim().replace(/\s+/g, " ");
  if (row.state === "open") return `${question}, asked by ${inSentence(row.askedBy)} ${agoWords(row.askedAt, now)}, ${openLine(row)}`;
  return `${question}, ${closedLine(row)}`;
}

// The opened decision ------------------------------------------------------------

/** Where it stands, at the top: a word, and a line on what that means. */
export const STATE_WORDS = {
  open: "Waiting for you",
  openWhy: "Nothing goes ahead until you answer.",
  answered: "Answered",
  answeredUnread: (name: string) => `The next session on ${name} reads it.`,
  read: "Read",
  withdrawn: "Withdrawn",
  done: "Done",
} as const;

export const WHY_HEADING = "Why it's your call";
export const WAITS_HEADING = "What waits";
export const OPTIONS_HEADING = "The options";
export const WORDS_HEADING = "Your words";
export const ANSWER_HEADING = "Your answer";
export const TRAIL_HEADING = "Trail";
export const recommendedWords = (place: number) => `Recommended: option ${optionNumber(place)}`;
export const RECOMMENDED = "Recommended";
export const changesWords = (changes: string) => `Changes: ${changes}`;
export const WORDS_HINT = "Optional. They go with the option you pick, or on their own.";

/** The answer buttons: no key, as Approve has none. */
export const OK_PICK = "OK, go with this";
export const CHOOSE = "Choose this";
export const THOUGHTS_ONLY = "Send thoughts only";
export const CHANGE_ANSWER = "Change my answer";
export const KEEP_ANSWER = "Keep my answer";
export const UNTIL_READ = "Until a session reads it.";

/** The buttons, read with what they answer: "OK, go with this, 1. Buy it now". */
export const optionButtonName = (label: string, place: number, name: string) => `${label}, ${optionNumber(place)}. ${name.trim().replace(/\s+/g, " ")}`;

/** Over the words, when a run nobody watched asked it: why its files are words only. */
export const UNWATCHED_LINE = "Asked by a run nobody watched. Its files are shown as words only, with no buttons. Read it closely before you answer.";

/** Over the words, when the agent changed them since you opened it. */
export const CHANGED_LINE = "The agent changed this while you had it open. These are the new words.";

/** Under "Why it's your call", once it hasn't been confirmed for a week. */
export const staleLine = (days: number, name: string) => `${notConfirmedWords(days)}. The next session on ${name} is asked to confirm it or withdraw it.`;

/** Once an agent has read your answer: why there is no "Change my answer". */
export const readLine = (who: string, when: string) => `Read by ${inSentence(who)}, ${when}. To change it now, tell the agent.`;

/** A file that is gone, beside its words. */
export const FILE_GONE = "not found";

/** The notice after an answer, with Undo; after Undo; after a change of answer. */
export const answeredWords = (question: string) => `Answered ${named(question)}.`;
export const undoneWords = (question: string) => `${named(question)} waits for your answer again.`;
export const changedAnswerWords = (question: string) => `Changed your answer to ${named(question)}.`;

/** The facts line: "D-7 · Home office · asked today, 9:12 AM by your session". */
export const askedWords = (when: string, who: string) => `asked ${when} by ${inSentence(who)}`;

/** The task it names. */
export const taskWords = (title: string) => `For the task ${named(title)}`;

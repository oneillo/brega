// What the store holds and the words every door (window, command line,
// connector) uses with it. The rules are in the store (open.ts, access.ts); this is its shape.
//
// Code runs on Node's own TypeScript support (types are stripped, nothing is
// compiled), so only erasable syntax: no enums, no namespaces, no parameter
// properties. Relative imports name the .ts file.

import type { ListRole, Reminder } from "../reminders/types.ts";

/** A task's number. T-142 is 142. Numbers are never reused. */
export type TaskId = number;

/** A calendar day, "YYYY-MM-DD", in the Mac's own time zone. Defer until and Due are days, with no time. */
export type Day = string;

/** A moment, as an ISO 8601 string in UTC ("2026-11-12T17:03:00.000Z"). */
export type Moment = string;

export type Status = "open" | "in_progress" | "done" | "dropped";
export const STATUSES: readonly Status[] = ["open", "in_progress", "done", "dropped"];

export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
/** The days of the week in order, Monday first. */
export const WEEKDAYS: readonly Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

export type RepeatEvery = "day" | "week" | "month" | "year";
export const REPEAT_EVERY: readonly RepeatEvery[] = ["day", "week", "month", "year"];

/** The most a repeat's interval can be: every 99 days, weeks, months or years. */
export const MAX_REPEAT_INTERVAL = 99;

/**
 * How a task repeats (spec: "What a task holds"). The store keeps and checks
 * it, and makes the next one when a repeating task is done (repeat.ts says
 * on which day).
 */
export interface RepeatRule {
  every: RepeatEvery;
  /** 1 is every day (week, month, year), 2 every second one, up to MAX_REPEAT_INTERVAL. */
  interval: number;
  /**
   * Only with every "week": the days it comes back on, at least one, in week
   * order with none twice. Null otherwise, and null with "week" means once a
   * week. Given in any order, they are kept in week order.
   */
  weekdays: Weekday[] | null;
}

/**
 * Who is doing something. The door works this out (see actor.ts) from how
 * it was reached and how the session was started: never from a tool's
 * arguments, a flag or anything else the caller says about itself.
 */
export type Actor =
  /** You: in the window, or at the command line with no session token and no agent's mark (AGENT_MARK_ENV). */
  | { kind: "you"; via: "window" | "command line" }
  /**
   * An agent in a session you started yourself: the session has no record
   * in the store. Its tasks are yours. Through the connector, or at the command
   * line in its shell (found by AGENT_MARK_ENV).
   */
  | {
      kind: "own session";
      via: "connector" | "command line";
      /**
       * Set for a session with the mark (NOBODY_WATCHING_ENV), on its writes
       * to a task through the connector and at the command line: kept as one
       * nobody watched (attended false), so its change fences Start (B36-S6)
       * and its own words put the line above Start (B39-1).
       */
      marked?: true;
    }
  /** An agent in a session the app started (Start, or a hand-off), found by the token in its environment. */
  | { kind: "started session"; via: "connector" | "command line"; session: SessionRecord }
  /** The app itself: making the next repeat, sending a failed hand-off back. `why` goes on the trail. */
  | { kind: "app"; why: string };

/** Who did something, as it is kept on a task's trail and as its origin. */
export interface By {
  kind: "you" | "own session" | "started session" | "app";
  /** How it reached the store. Null for the app itself. */
  via: "window" | "command line" | "connector" | null;
  /** The session's record, for a started session. */
  sessionId: number | null;
  /** The session's agent ("writer", "claude" for plain Claude), for a started session. */
  agent: string | null;
  /** For a started session: whether you started it yourself (true) or it ran with nobody watching (false). */
  attended: boolean | null;
}

export interface Task {
  id: TaskId;
  /** "T-142". */
  ref: string;
  /** One line, never empty. */
  title: string;
  /** Free text, the context an agent gets. May be long. "" when there are none. */
  notes: string;
  /** The task is left out of lists until this day (groups.ts, isDeferred), unless they ask for deferred tasks too. */
  deferUntil: Day | null;
  /** Its deadline. */
  due: Day | null;
  repeat: RepeatRule | null;
  /** Null means you. Otherwise an agent's name ("writer", "claude" for plain Claude). */
  who: string | null;
  /** The agent that fits the task, which Start offers first. Same rules as an agent's name in `who`. */
  suggestedAgent: string | null;
  status: Status;
  /**
   * Set when the task is handed off: the moment `who` should be started on it
   * (now, or later). Cleared when a session starts on it or it is handed back.
   * Setting `who` alone hands nothing off and starts nothing.
   */
  handoffAt: Moment | null;
  /**
   * How many times a hand-off of this task has been started. At two it is no
   * longer due, and it goes back to you (Batch 3). Only you handing
   * it off again sets it back to 0; handing it back keeps it.
   */
  handoffTries: number;
  /** Made by an unattended run, and not yet approved: no agent may be started on it or hand it off. */
  waitingForOk: boolean;
  approvedAt: Moment | null;
  /** Who made it. Set once, never changed (the database refuses). */
  origin: By;
  createdAt: Moment;
  updatedAt: Moment;
  /** When it was done or dropped. Null while open or in progress. */
  finishedAt: Moment | null;
  /**
   * Who finished or dropped it. Null while open or in progress, and for a
   * task finished before this was kept (a file from Batch 1 with no trail line saying who).
   */
  finishedBy: By | null;
  /**
   * An agent finished or dropped it, and you haven't said you have looked
   * (spec: Review, "Finished by agents"). Set when an agent ("own session" or
   * "started session") marks it done or dropped. Only the window clears it,
   * through review.ts, or bringing the task back does.
   */
  toReview: boolean;
  /**
   * Its place in the order within its day (tasks with the same due day):
   * lower comes first. A new task goes to the top of its day, and so does a
   * task whose due day changes. Only moveTask rearranges it.
   */
  position: number;
}

/**
 * A task whose review mark the window cleared (Looks good, Clear all), as it
 * was then: clearing changes no updatedAt. Command-Z puts the mark back only
 * while it is the same (src/store/review.ts, Batch 10, F-2).
 */
export interface Looked {
  id: TaskId;
  updatedAt: Moment;
}

export type TrailKind =
  | "made"
  | "changed"
  | "in_progress"
  | "note"
  | "done"
  | "dropped"
  | "restored"
  | "handed_off"
  | "handed_back"
  | "session_started"
  | "session_ended"
  | "approved"
  /** The app made a repeating task's next one: on the task that was done, which one it is and when. */
  | "next";

/** One line of a task's trail. Lines are only ever added: never changed, never removed. */
export interface TrailEntry {
  id: number;
  taskId: TaskId;
  at: Moment;
  by: By;
  kind: TrailKind;
  /** Plain words: what changed, or the agent's own summary. */
  text: string;
}

/** A session the app started for one task (Start, or a hand-off). */
export interface SessionRecord {
  id: number;
  /** "S-7". */
  ref: string;
  /** The task it was started for. It may read and change that task and the tasks it added, nothing else. */
  taskId: TaskId;
  agent: string;
  /**
   * True only when you started it from the window. Anything else (the
   * heartbeat, the command line) counts as nobody watching. Worked out from
   * the starter's own Actor, never passed in.
   */
  attended: boolean;
  startedBy: "window" | "command line" | "app";
  /**
   * Started for a hand-off whose time had come (store.startSession with
   * `handoff`). If it ends with its task not done, the task is tried once
   * more before it goes back to you. A Start from the window is not one,
   * even on a task with a pending hand-off.
   */
  handoff: boolean;
  /**
   * Where it runs, so the window can show it: Rex's ID for the pane it runs
   * in. Set once, by the starter, after the pane opens. Null until then.
   */
  place: string | null;
  startedAt: Moment;
  endedAt: Moment | null;
  /**
   * Null while it runs. When it ended: true if its task was still in
   * progress, so the task went back (to be tried again, or to you),
   * false if the task was done, dropped or handed back by then.
   */
  endedUnfinished: boolean | null;
}

/** Which session records to list (store.sessions). Newest started first. */
export interface SessionFilter {
  /** Only this task's sessions. */
  taskId?: TaskId;
  /** Only sessions that haven't ended (true), or only ended ones (false). */
  live?: boolean;
  /** Only sessions started at or after this moment (the hand-offs' daily cap). */
  startedSince?: Moment;
  /** Only sessions started for a hand-off (true), or only other ones (false). */
  handoff?: boolean;
  /** Default 200, never more than 1000. */
  limit?: number;
}

export interface NewTask {
  title: string;
  notes?: string;
  deferUntil?: Day | null;
  due?: Day | null;
  /** A rule's interval may be left out (1), and so may its weekdays (null). */
  repeat?: RepeatRule | null;
  who?: string | null;
  suggestedAgent?: string | null;
}

/** The parts of a task that can be changed. A part left out stays as it is; null clears it. */
export interface TaskChanges {
  title?: string;
  notes?: string;
  deferUntil?: Day | null;
  due?: Day | null;
  repeat?: RepeatRule | null;
  who?: string | null;
  suggestedAgent?: string | null;
}

export interface TaskFilter {
  /** Default: open and in progress. */
  status?: Status[];
  /** Words to find in the title or notes, ignoring case. */
  text?: string;
  /** An agent's name, or null for your own. Left out: anyone. */
  who?: string | null;
  /**
   * Default false: open and in-progress tasks deferred past today (the
   * store's own clock) are left out. True includes them. Done and dropped
   * tasks are never left out for this.
   */
  deferred?: boolean;
  /**
   * Default "made": newest made first. "finished": newest done or dropped
   * first (the Done tab). "list": the order a list shows them
   * (groups.inListOrder), with the limit cut after ordering, so past due and
   * today come first however many newer tasks there are.
   */
  order?: "made" | "finished" | "list";
  /**
   * Only the tasks in Review under "Finished by agents" on this day
   * (groups.inReview), found from their mark, so none is missed however
   * many other tasks were finished since.
   */
  review?: Day;
  /**
   * True: only tasks waiting for your OK. False: none of them. Left
   * out: both. The window reads the two apart, so no number of waiting
   * tasks can push the person's own off the list (security review, W-4).
   */
  waiting?: boolean;
  /** Default 200, never more than 1000. */
  limit?: number;
}

export type ErrorCode =
  /** No task (or session) by that ID. */
  | "not_found"
  /** This caller may not do this. The message says why, in plain words. */
  | "not_allowed"
  /** The task waits for your OK, and that blocks this. */
  | "waiting_for_ok"
  /** Bad input: an empty title, a day that isn't a date, a repeat that isn't a rule. */
  | "invalid"
  /** The file stayed locked by another program for longer than the wait. */
  | "busy"
  /** The file was written by a newer version of the app. It is left untouched. */
  | "newer_file"
  /** A hand-off's start found it no longer due: another start took it, or it was changed or called off. */
  | "not_due"
  /** An agent's session is already working on the task. One at a time. */
  | "running";

/** Every refusal the store makes. `message` is plain words a person can read. */
export class StoreError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "StoreError";
    this.code = code;
  }
}

/** The environment variable a starter puts the session's token in. Only its hash is kept in the store. */
export const SESSION_TOKEN_ENV = "TASKS_SESSION_TOKEN";

/**
 * The environment variable Claude Code sets in the shells it runs. At the
 * command line with no session token, it tells an agent from you.
 */
export const AGENT_MARK_ENV = "CLAUDECODE";

/**
 * The environment variable whatever starts a session nobody watches (a relay,
 * a scheduled run) may set to 1. Brega didn't start such a session, so it has
 * no token, and without this mark it counts as one the person started and
 * watches. The mark only takes rights away: with it, such a session can read
 * Reminders but not write to them (security review B34-S1).
 */
export const NOBODY_WATCHING_ENV = "TASKS_NOBODY_WATCHING";

/** "T-142" from 142. */
export const taskRef = (id: TaskId) => `T-${id}`;

/** 142 from "T-142", "t-142" or "142". Null if it isn't one. */
export function parseTaskRef(text: string): TaskId | null {
  const m = /^\s*(?:[Tt]-?)?(\d{1,9})\s*$/.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 ? n : null;
}

// Reminders agents add to Apple Reminders (Batch 34; the behaviour is
// spec.md, "Apple Reminders: a personal list and a shared one"). Written by
// the batch's lead so the connector's tools (src/store/reminders.ts,
// src/connector/) and the window's Review (src/main/review.ts) build against
// the same thing. The way to Reminders itself is src/reminders/types.ts.
//
// Who may add: an agent through the connector, nobody else (no command for
// it, nothing in the window). From a session someone watches (a session the
// person started themselves, or a Start from the window, T16) it goes straight
// in; from a run nobody watched (access.unwatched) it waits for the person's
// OK.
//
// "The same session", for the 15 minutes, is worked out like the actor,
// never passed by the agent: a started session by its record; a session the
// person started themselves (no token) by the connector process that serves it,
// from a random key the connector makes when it starts and keeps in memory. A
// restarted connector is a new session: it can no longer change what the
// old one added (it fails closed).
//
// Brega keeps no copy of a reminder once it is in Reminders: only the short
// record below (no title, no note), dropped after its 15 minutes. A waiting
// reminder's words leave the file once the person approves or dismisses it.

/** How long the session that added a reminder may change or delete it. One number in one place. */
export const REMINDER_WINDOW_MINUTES = 15;

/**
 * "The same session" for reminders: "S-<record id>" for a started session,
 * "P-<random key>" for a session the person started themselves, served by one
 * connector process.
 */
export type ReminderSessionKey = string;

/**
 * The short record of a reminder a session put straight into Reminders, so
 * that session (and no other) may change or delete it for 15 minutes. No
 * title, no note. Dropped once its 15 minutes are up.
 */
export interface ReminderRecord {
  /** Its ID in Reminders. */
  reminderId: string;
  sessionKey: ReminderSessionKey;
  role: ListRole;
  /** The list's ID in Reminders when it was added: a change after Settings names another list is refused. */
  listId: string;
  addedAt: Moment;
}

/**
 * A reminder a run nobody watched added: it waits in Review under "Waiting
 * for your OK" until the person approves it (it goes to Reminders and leaves
 * Brega) or dismisses it (its words leave the file; the notice's Undo puts it
 * back, from what the window still holds).
 */
export interface WaitingReminder {
  id: number;
  /** "R-3": how the session that added it names it, to change or withdraw it. */
  ref: string;
  role: ListRole;
  /** The list's ID when it was added. Approve sends it only if Settings still names this list for the role; otherwise it stays waiting, with the reason. */
  listId: string;
  /** One line, at most LIMITS.reminderTitle characters. */
  title: string;
  /** At most LIMITS.reminderNote characters. */
  note: string | null;
  /** YYYY-MM-DD, the Mac's time zone. */
  day: Day | null;
  /** HH:MM (24-hour). Only with a day. */
  time: string | null;
  /** Always a started session nobody watched. */
  by: By;
  /** The task that session was started for: where it came from. */
  taskId: TaskId;
  createdAt: Moment;
  /**
   * Changes with every change the session makes. Approve names the one the
   * window showed, and is refused if it differs: what goes is what the person
   * read.
   */
  updatedAt: Moment;
  /** Why the last Approve couldn't send it, in one plain line. Null if none failed. */
  sendFailure: string | null;
}

/** What an agent's add or change of a reminder did. */
export type ReminderOutcome =
  /** It is in Reminders now. */
  | { kind: "sent"; reminder: Reminder; role: ListRole }
  /** It waits for the person's OK (a run nobody watched). */
  | { kind: "waiting"; waiting: WaitingReminder };

// The doors, as src/store/reminders.ts (item 1) gives them. Every one works
// out who may act from the Actor and the session key, never from the agent.
//
// For the connector (an agent):
//   addReminder(store, bridge, actor, key, role, reminder: NewReminder): Promise<ReminderOutcome>
//     Checks and caps the words (inputs.ts), at most LIMITS.remindersPerSession
//     per session (counted with no words kept, for the session's life),
//     and for a run nobody watched it also counts in its 100 writes
//     (a trail line on its task naming the list and R-n, never the words).
//   readReminders(store, bridge, actor, role): Promise<Reminder[]>
//   changeReminder(store, bridge, actor, key, id: string, change: ReminderChange): Promise<ReminderOutcome>
//   deleteReminder(store, bridge, actor, key, id: string): Promise<void>
//     id is a Reminders ID (only one this session's record names, inside its
//     15 minutes) or "R-n" (a waiting one this session added, inside its 15
//     minutes, not yet approved). Anything else: StoreError "not_allowed",
//     with the same words whether it exists or not.
//
// For the window only (src/store/approve.ts; nothing the connector or the
// command line loads may import it, as tests/store-doors.test.ts checks):
//   waitingReminders(store, actor): WaitingReminder[]
//   approveReminder(store, bridge, actor, id: number, seenUpdatedAt: Moment): Promise<void>
//   dismissReminder(store, actor, id: number): DismissedReminder (with sendingAt)
//   undoDismissReminder(store, actor, dismissed: DismissedReminder): DismissedReminder

// Decisions: the calls only the person can make (Batch 36; the behaviour is
// spec.md, "Decisions", and the plan's appendix, review/decisions-plan.md).
// Written by the batch's lead so the store and connector
// (src/store/decisions.ts, src/connector/) and the window's tab
// (src/main/views.ts, src/renderer/decisions/) build against the same thing.
//
// A decision is not a task: it has its own tables, its own IDs (D-1, D-2)
// and its own trail, and never shows on the Tasks tab, in its counts or in
// search. Every decision waits for the person: there is no kind that goes
// ahead.
//
// Who asked, whether anyone watched, and "the same session" are worked out
// as for reminders (sessionKeyOf in src/store/reminders.ts): a started
// session by its record ("S-7"); a session Brega didn't start by its
// connector process's random key ("P-..."). "Nobody watching" is a hand-off
// (access.unwatched), or a connector started with NOBODY_WATCHING_ENV. Never
// from anything the agent passes.

/** A decision's number. D-7 is 7. Numbers are never reused. */
export type DecisionId = number;

/** "D-7" from 7. */
export const decisionRef = (id: DecisionId) => `D-${id}`;

/** 7 from "D-7", "d-7" or "7". Null if it isn't one. */
export function parseDecisionRef(text: string): DecisionId | null {
  const m = /^\s*(?:[Dd]-?)?(\d{1,9})\s*$/.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 ? n : null;
}

/**
 * Why a call is the person's: one of nine, from the rule they added to their
 * own instructions on 2026-11-30. Stored as these keys, so they never change.
 */
export type DecisionReason =
  | "spends_money"
  | "publishes_or_shares"
  | "deletes_data"
  | "loosens_guard"
  | "account_access"
  | "voice_in_public"
  | "needs_time"
  | "breaks_rule"
  | "real_tradeoff";

export const DECISION_REASONS: readonly DecisionReason[] = [
  "spends_money",
  "publishes_or_shares",
  "deletes_data",
  "loosens_guard",
  "account_access",
  "voice_in_public",
  "needs_time",
  "breaks_rule",
  "real_tradeoff",
];

/**
 * Each reason as the person sees it in the window (`shown`), and as the
 * connector's tool explains it to an agent (`told`). One place for both.
 */
export const REASON_WORDS: Readonly<Record<DecisionReason, { shown: string; told: string }>> = {
  spends_money: { shown: "Spends money", told: "Any amount." },
  publishes_or_shares: { shown: "Publishes or shares", told: "Something goes out to other people." },
  deletes_data: { shown: "Deletes your data", told: "Anything of theirs removed for good." },
  loosens_guard: { shown: "Loosens a guard", told: "A permission, fence or security rule gets weaker." },
  account_access: { shown: "New access to your accounts", told: "A new way into an account or service of theirs." },
  voice_in_public: { shown: "Your voice in public", told: "Words that go out as theirs." },
  needs_time: { shown: "Needs your time", told: "Something only they can do, or that takes their time." },
  breaks_rule: { shown: "Breaks a rule you gave", told: "It goes against one of their rules." },
  real_tradeoff: { shown: "A real trade-off", told: "Nothing in their rules picks, and each option costs something real." },
};

/** Open: waits for the person. Answered: the person answered, not yet closed by an agent. Closed: acted on, or withdrawn. */
export type DecisionState = "open" | "answered" | "closed";

/** One of a decision's two or three options. */
export interface DecisionOption {
  /** At most LIMITS.decisionOptionName characters, one line. */
  name: string;
  /** What it means. At most LIMITS.decisionOptionMeans. */
  means: string;
  /** What it changes or affects. At most LIMITS.decisionOptionChanges. */
  changes: string;
}

/** The person's answer. They give it in the window (src/store/decide.ts), or through a session they opened (src/store/answer-session.ts). */
export interface DecisionAnswer {
  /** The option the person chose, by its place (0, 1 or 2), or null for "Send thoughts only". */
  option: number | null;
  /** The person's own words, as typed. "" when the person wrote none. At most LIMITS.decisionWords. */
  words: string;
  at: Moment;
  /** Always the person: "you". In the window (via "window"), or recorded through a session the person opened (via null; Batch 37). */
  by: By;
  /** "window", or "session": recorded through a session the person opened, from their words in its chat (Batch 37). */
  through: "window" | "session";
  /** When a session first listed it by name (it is then read: no Undo, no change). Null until then. */
  readAt: Moment | null;
  readBy: By | null;
}

export interface Decision {
  id: DecisionId;
  /** "D-7". */
  ref: string;
  /** What it is for, as the agent gave it (trimmed, at most LIMITS.decisionName). Shown as "For" and as the group's heading. */
  name: string;
  /**
   * The name folded for comparing: NFKC, lower case, runs of spaces made one,
   * trimmed. Two decisions are for the same thing when their keys match.
   */
  nameKey: string;
  /** One line. */
  question: string;
  reason: DecisionReason;
  /** One sentence on why the reason applies here. */
  reasonWhy: string;
  /** What waits meanwhile. */
  whatWaits: string;
  /** Two or three. */
  options: DecisionOption[];
  /** The recommended option, by its place in `options`. */
  pick: number;
  pickWhy: string;
  /** Up to LIMITS.decisionFiles full paths (starting with / or ~/) or https:// addresses. */
  files: string[];
  /** A task it belongs to, only one the asker may change. */
  taskId: TaskId | null;
  /** Who asked, set by Brega. */
  askedBy: By;
  /** "The same session" that asked (ReminderSessionKey's form). Never shown or given to an agent. */
  askerKey: string;
  /** Asked by a run nobody watched (a hand-off, or a session with the mark): its files show as plain words, with no buttons. */
  unwatched: boolean;
  state: DecisionState;
  askedAt: Moment;
  /**
   * When its words were last set: asked, or replaced. The window sends it
   * back with the person's answer: refused once if it differs, so what they answer is
   * what they read.
   */
  wordsAt: Moment;
  /** The last ask, replace or confirm. "Not confirmed" (LIMITS.decisionStaleDays) is worked out from it, never stored. */
  touchedAt: Moment;
  answer: DecisionAnswer | null;
  closedAt: Moment | null;
  closedBy: By | null;
  /** "withdrawn" (open, called off by an agent) or "done" (answered, acted on). */
  closedHow: "withdrawn" | "done" | null;
  /** The agent's line on why, or what it did. */
  closedWhy: string | null;
}

export type DecisionTrailKind =
  | "asked"
  | "replaced"
  | "confirmed"
  | "answered"
  | "answer_changed"
  | "answer_undone"
  | "read"
  | "withdrawn"
  | "closed";

/** One line of a decision's trail. Only ever added: never changed, never removed. */
export interface DecisionTrailEntry {
  id: number;
  decisionId: DecisionId;
  at: Moment;
  by: By;
  kind: DecisionTrailKind;
  /** Plain words. For "replaced", the old words in short; for "answered", the person's choice and words. */
  text: string;
}

/** What an agent gives to ask (ask_decision). Checked and capped by inputs.ts; every part required but files and task. */
export interface NewDecision {
  name: string;
  question: string;
  reason: DecisionReason;
  reasonWhy: string;
  whatWaits: string;
  options: DecisionOption[];
  pick: number;
  pickWhy: string;
  files?: string[];
  task?: TaskId | null;
}

/** change_decision: replace its words (the session that asked, while open), or confirm it still stands. */
export type DecisionChange =
  | { op: "replace"; decision: Omit<NewDecision, "name" | "task"> }
  | { op: "confirm"; why: string };

/** close_decision: withdraw an open one, or say what was done on an answered one. `why` is one line. */
export interface DecisionClose {
  how: "withdraw" | "done";
  why: string;
}

/** list_decisions: one name, or (for a session that may list every decision) all. */
export interface DecisionFilter {
  name?: string;
}

/** What list_decisions gives back. */
export interface DecisionListing {
  /** Open and answered ones, then those closed in the last LIMITS.decisionClosedDays days. */
  decisions: Decision[];
  /**
   * Each decision as one block of plain text to show as it is (the
   * question, its options, the pick, the person's answer and when), in the same
   * order.
   */
  blocks: string[];
  /** Open ones past LIMITS.decisionStaleDays with no confirm: the session is told to confirm or withdraw each. */
  toConfirm: DecisionId[];
}

// The doors, as src/store/decisions.ts (item 1) gives them. Every one works
// out who may act from the Actor and the session key (sessionKeyOf), and
// whether anyone watched from the Actor and the connector's mark, never from
// the agent. Who may do what is the plan's appendix table.
//
// For the connector (an agent):
//   askDecision(store, actor, key, nobodyWatching, input: unknown): { decision: Decision; namesInUse: string[] | null }
//   listDecisions(store, actor, key, nobodyWatching, filter: DecisionFilter): DecisionListing
//   readDecision(store, actor, key, nobodyWatching, id, name?): { decision: Decision; trail: DecisionTrailEntry[] }
//   changeDecision(store, actor, key, nobodyWatching, id, change: DecisionChange, name?): Decision
//   closeDecision(store, actor, key, nobodyWatching, id, close: DecisionClose, name?): Decision
//     `name` (the tools' "for"), when given, must be the decision's name. A
//     session with the mark gives it to reach a decision it didn't ask.
//   decisionBlock(decision, now: Moment): string   (the block list_decisions gives)
//   notConfirmedDays(decision, now: Moment): number | null   (for a row's "Not confirmed for 9 days")
//   Refusals: StoreError "not_allowed" with plain words; past a cap the words
//   are DECISION_CAP_WORDS. The command line has no door to any of these.
//
// For the window only (src/store/decide.ts; nothing the connector or the
// command line loads may import it, as tests/store-doors.test.ts checks):
//   windowDecisions(store, actor): { open: Decision[]; closedThisWeek: Decision[] }
//   decisionWithTrail(store, actor, id): { decision: Decision; trail: DecisionTrailEntry[] } | null
//   answerDecision(store, actor, id, answer: { option: number | null; words: string }, seenWordsAt: Moment): Decision
//     Open: answers it. Answered and not yet read: changes the answer.
//     Refused (StoreError "not_allowed", the message says the words changed)
//     when seenWordsAt differs, and once read. decide.ts exports that
//     message as WORDS_CHANGED, and wordsChanged(error) tells it apart.
//   undoAnswer(store, actor, id): Decision   (back to open; refused once read)

/** Past a cap, the refusal says this, never that the agent should decide. */
export const DECISION_CAP_WORDS = "Don't make this call yourself. Note it where the work is kept and ask later.";

// What the window and the app's main process say to each other. The window
// never touches the store: it asks the main process for what to show, and
// sends it changes. The main process calls the store as you in the window
// ({ kind: "you", via: "window" }), so nothing the window sends can claim to
// be anyone else.
//
// The main process answers in src/main/ipc.ts (what each tab holds is built
// in src/main/views.ts), the bridge that carries these calls is
// src/preload/preload.ts, and the window reaches them as `window.tasks`.
// Only types here, and the channel names: this file is in both the main
// process's bundle and the window's.
//
// The window has three tabs (spec, "What you see"): Tasks, Review and Done.
// One call, view(), gives everything the window shows around the list: the
// groups, the counts on the switch and on the Review tab, and today's date.
//
// Batch 3 adds agents on tasks (the lead wrote these additions first):
// - Item 1 (Start with agent): agents(), start(), showInRex(), and the
//   detail's `running`, `stopped` and `startWith`. Its window part is
//   src/renderer/start/ (#detail-start); its main-process part is
//   src/main/start*.ts, called from ipc.ts.
// - Item 3 (the trail and what agents did): review(), and each row's
//   `running` on the Agents side. Its window parts are src/renderer/trail/
//   (#detail-trail) and src/renderer/agents/; its main-process part is
//   src/main/review*.ts, called from ipc.ts.
// The lead filled `running`, `stopped` and `startWith` in ipc.ts and
// views.ts; startWith comes from src/launch/agents.ts (item 1's).
//
// Who built what in Batch 2:
// - Item 2 (the app and its tabs): src/main/** apart from shortcut* and
//   menu*, src/renderer/shell/**, src/renderer/lists/**. The tabs, the
//   switch, the groups and rows, the detail pane's facts and trail, words
//   for each group, and refreshing.
// - Item 3 (working with tasks): src/renderer/edit/**, src/main/shortcut*,
//   src/main/menu*. Quick add, the shortcut from any app, the parts of a task
//   you can change, defer, drag, finish, drop, bring back, undo and search.
// Additions to this file are welcome from either, as long as they only add.
//
// Batch 4 adds (the lead wrote these first):
// - Item 1 (waiting for your OK): ReviewAction "approve", answered in
//   src/main/review.ts through the window's own door, src/store/approve.ts.
//   "Dismiss" is a change: drop (Bring back in Done returns it, still
//   waiting). It isn't on Command-Z's list, which is editing's own.
//   Its window part is src/renderer/waiting/ (drawWaitingParts, called by the
//   lists right after they draw, as the agents' parts are). The detail's
//   `madeIn` says where a waiting task came from (filled in ipc.ts).
//   Since Batch 6, Dismiss goes through editing's changes, so Command-Z
//   brings it back, still waiting.
// - Item 3 (help): Help > Brega Help. Since Batch 9 (item 12) it opens in a
//   window of its own (src/main/help.ts), with no bridge, so it has nothing here.
//
// Batch 6 adds the restore change's `takeBackNext`: undo of a finish takes
// back the next one of a repeating task that finish made, if nobody touched it.
//
// Batch 9 (item 8) adds links in the notes: the detail's `links`, and
// openLink(), which opens one for the person's click. Found and judged in src/links/,
// opened in src/main/links.ts, which checks every click again from the store
// and the disk. The bridge sends it only while the person's click is in effect.
//
// Batch 34 (item 2) adds reminders waiting for the person's OK (spec, "Apple
// Reminders"): Review's "Waiting for your OK" group carries `reminders`
// beside its task rows (ReminderRow, built in src/main/views.ts from the
// window's own door, src/store/approve.ts), and ReviewAction gains three
// ops for them, answered in src/main/review.ts. Their window part is
// src/renderer/waiting/ (the opened view) and src/renderer/lists/ (the row).
//
// Batch 36 adds the Decisions tab (spec, "Decisions"; the lead wrote these
// first). A decision is not a task: the tab's view carries `decisionGroups` and
// `closedThisWeek` (DecisionRow, built in src/main/views.ts from the window's
// own door, src/store/decide.ts) and no task groups. decision() gives one
// opened (DecisionDetail), decide() sends the person's answer, its Undo and
// "Change my answer", answered in src/main/ipc.ts through decide.ts. Its window
// part is src/renderer/decisions/. Every view carries `decisionCount`, the
// count on the tab. Command-3 shows Decisions and Command-4 Done.
//
// Batch 12 adds Done in groups by day (item 5: a DoneDayKey for each day, built
// in src/main/views.ts), and a row's `handedBack` (item 7: the mark on a row
// an agent handed back, from the store's handedBack, which reads the trail).

import type { AgentChoice } from "../launch/agents.ts";
import type { ListRole } from "../reminders/types.ts";
import type {
  By,
  Day,
  Decision,
  DecisionId,
  DecisionReason,
  DecisionTrailEntry,
  ErrorCode,
  Looked,
  NewTask,
  SessionRecord,
  Task,
  TaskChanges,
  TaskId,
  TimeGroup,
  TrailEntry,
} from "../store/index.ts";

export type {
  AgentChoice,
  By,
  Day,
  Decision,
  DecisionId,
  DecisionReason,
  DecisionTrailEntry,
  ListRole,
  Looked,
  NewTask,
  SessionRecord,
  Task,
  TaskChanges,
  TaskId,
  TimeGroup,
  TrailEntry,
};

/** In the order they stand: Decisions between Review and Done (Batch 36). */
export type TabKey = "tasks" | "review" | "decisions" | "done";

/** The switch at the top of Tasks: the tasks that depend on you, the ones with agents, or both. */
export type Whose = "mine" | "agents" | "all";

/** What the window asks to see. */
export type ViewRequest =
  /** The Tasks tab. Deferred tasks are left out unless `showDeferred`. Tasks waiting for your OK are in Review, not here. */
  | { tab: "tasks"; whose: Whose; showDeferred: boolean }
  /** Review: waiting for your OK, and finished by agents. */
  | { tab: "review" }
  /** Decisions (Batch 36): open ones grouped by name, then "Closed this week". No task groups. */
  | { tab: "decisions" }
  /** Done: done and dropped, newest first, in a group for each day (Batch 12, item 5). */
  | { tab: "done" }
  /** Every task whose title or notes have these words, whatever its status. */
  | { search: string };

/**
 * One of Done's groups (Batch 12, item 5): the tasks done or dropped on that
 * day, the person's own day on the Mac, as Tasks' groups are. "done:2026-11-13".
 */
export type DoneDayKey = `done:${Day}`;

/** The groups a view can have. Tasks has the five by time; Review has two; Done one for each day it has tasks; a search one. */
export type GroupKey = TimeGroup | "waiting" | "finished" | DoneDayKey | "found";

/** A task as a row: all of it but the notes, which only the detail pane shows (it fetches the task whole). */
export interface Row extends Omit<Task, "notes"> {
  /** Hidden until its defer day: only there when "Show deferred" is on, and shown greyed. */
  deferred: boolean;
  /** The agent's session working on it now, if one is (the Agents side's "running now"). */
  running: SessionRecord | null;
  /**
   * Only on Review's "Finished by agents" rows (item 3): what the agent said
   * it did, in its own words: the note it left on finishing, else its last
   * note on the trail. Null when it said nothing (src/main/review.ts).
   */
  summary?: string | null;
  /**
   * An agent handed it back to the person and that is still the news: who did
   * (Batch 12, item 7). It goes when the person changes the task, it is started again
   * or handed off, or it is finished (store.handedBack). Null otherwise, and
   * on rows that aren't open.
   */
  handedBack?: By | null;
  /** You have opened it in the window, as the tasks file keeps it (Batch 29): an agent's task is New until then. */
  opened: boolean;
}

/**
 * A reminder a run nobody watched added, waiting for your OK (Batch 34). It
 * isn't a task: it has no box to tick, no trail and no ID you see. Approve
 * sends it to Reminders and it leaves Brega; Dismiss drops it.
 */
export interface ReminderRow {
  /** Its number in Brega, for Approve and Dismiss. Never shown. */
  id: number;
  /** One line. */
  title: string;
  note: string | null;
  /** YYYY-MM-DD, the Mac's time zone. */
  day: Day | null;
  /** HH:MM (24-hour). Only with a day. */
  time: string | null;
  /** Which of your two lists the agent asked for. */
  role: ListRole;
  /**
   * The list's name as Settings keeps it, when Settings still names the list
   * it was added for. Null when Settings names another list for its role
   * now, or none: Approve then can't send it.
   */
  listName: string | null;
  /** The run that added it. */
  by: By;
  /** The task that run was started for, by its title: what it was working on. Null if it can't be read. */
  startedFor: string | null;
  createdAt: string;
  /** What Approve names: what goes is what you read. */
  updatedAt: string;
  /** Why the last Approve couldn't send it, in one line. Null if none failed. */
  sendFailure: string | null;
  /** An Approve began sending it and never came back (the app closed mid-send): it may be in Reminders already. */
  staleSend: boolean;
  /** Its day, and its time if it has one, is before now (the window's clock). */
  passed: boolean;
}

/**
 * A decision as a row on the Decisions tab (Batch 36). The opened decision
 * fetches the rest (DecisionDetail).
 */
export interface DecisionRow {
  id: DecisionId;
  /** "D-7". */
  ref: string;
  /** What it is for, as the agent gave it. */
  name: string;
  question: string;
  reason: DecisionReason;
  /**
   * Who asked, as you read it: the agent's name for a session Brega started
   * ("Writer", "Claude"), "Your session" for one it didn't, as Review does.
   */
  askedBy: string;
  /** Added by builder tab in Batch 36: the agent's own name ("financial-advisor") for a session Brega started, for its colour as on every row; null for "Your session". */
  agent?: string | null;
  /** From a run nobody watched. */
  unwatched: boolean;
  askedAt: string;
  /** Open with no ask, replace or confirm for LIMITS.decisionStaleDays or more: how many days. Null otherwise. */
  notConfirmedDays: number | null;
  state: Decision["state"];
  /** Only under "Closed this week": who closed it ("You" for your answer, else as askedBy), when, how and why. */
  closedBy?: string;
  closedAt?: string;
  /** "answered" (you answered; no agent has closed it yet), "done" or "withdrawn". */
  closedHow?: "answered" | "done" | "withdrawn";
  closedWhy?: string | null;
  /**
   * Added by builder tab in Batch 36: your answer, on a row you answered (state
   * "answered", or "closed" after an answer): which option by its place and
   * name (null for thoughts only), whether it was the pick, and whether an
   * agent has read it. So the closed line can say "You said OK: ...".
   */
  answer?: { option: number | null; optionName: string | null; wasPick: boolean; read: boolean; through?: "session" };
}

/** One name's open decisions, oldest first. Groups come with the oldest decision first. */
export interface DecisionGroup {
  /** The name as the first decision gave it. */
  name: string;
  /** The folded name (Decision.nameKey): what makes it one group. */
  key: string;
  rows: DecisionRow[];
}

/** One decision, all of it, opened. */
export interface DecisionDetail {
  decision: Decision;
  /** Who asked, as the row says it. */
  askedBy: string;
  /** Its trail, oldest first. */
  trail: DecisionTrailEntry[];
  /**
   * Its files: a button each, unless it came from a run nobody watched, or
   * the file is gone (then plain words, `link` null). Opened through
   * openDecisionFile, which checks again.
   */
  files: { shown: string; link: Link | null }[];
  /** The task it names, by its title, if it has one and it can be read. */
  taskTitle: string | null;
  /** Answered and not yet read by an agent: Undo and "Change my answer" are there. */
  canChangeAnswer: boolean;
  notConfirmedDays: number | null;
}

/** The answer buttons and the notice's Undo on the Decisions tab (Batch 36). A session the person opened can record an answer too (src/store/answer-session.ts), but not through these. */
export type DecisionAction =
  /**
   * "OK, go with this" (option = the pick), "Choose this" (another option) or
   * "Send thoughts only" (option null). `words` is the box, "" if empty.
   * `seen` is the decision's wordsAt as the window showed it: refused once
   * if it changed since (ActionResult.changed), so what you answer is what you
   * read. On an answered, unread one, this is "Change my answer".
   */
  | { op: "answer"; id: DecisionId; option: number | null; words: string; seen: string }
  /** The notice's Undo: back to open. Refused once an agent has read the answer. */
  | { op: "undo-answer"; id: DecisionId };

export interface Group {
  key: GroupKey;
  /** In order: by due date and the order you dragged them for Tasks, newest finished first for each of Done's days. */
  rows: Row[];
  /**
   * Only on Review's "Waiting for your OK" (Batch 34): the reminders that
   * wait, newest first, drawn among the task rows by when each came. Counted
   * in `total` and in the Review tab's count.
   */
  reminders?: ReminderRow[];
  /**
   * How many tasks the group has in all, counted by the store (Batch 27,
   * Part A). More than its rows when a Tasks group holds more than the
   * window takes of it (views.ts, OPEN_LIMIT); otherwise the rows' number.
   */
  total: number;
}

export interface View {
  request: ViewRequest;
  /** The Mac's day, as the main process sees it. The window uses it for "today", "tomorrow" and the like. */
  today: Day;
  /**
   * The Mac's region ("en-GB"), which can differ from its language: a typed
   * "12/1" reads in the order the region writes a date (review B12-R3).
   * Electron's app.getSystemLocale(), filled in src/main/ipc.ts.
   */
  region: string;
  /** Every group the view has, in order, empty ones included. Tasks always has all five. */
  groups: Group[];
  /** True when there were more tasks than the window was given. */
  more: boolean;
  /** How many tasks each position of the switch holds: deferred ones only while Show deferred is on (Batch 13). */
  whoseCounts: Record<Whose, number>;
  /** The count on the Review tab. */
  reviewCount: number;
  /** The count on the Decisions tab: open decisions, waiting for your answer (Batch 36). */
  decisionCount: number;
  /** Only for { tab: "decisions" }: open decisions by name, the group with the oldest first. */
  decisionGroups?: DecisionGroup[];
  /** Only for { tab: "decisions" }: answered and withdrawn ones of the last 7 days, newest first. */
  closedThisWeek?: DecisionRow[];
  /** No tasks at all, of any kind, open, waiting, done or dropped: the window's first run (Batch 10, F-22). */
  firstRun: boolean;
}

/** One task, all of it. */
export interface Detail {
  task: Task;
  /** Oldest first. Read-only: nothing in the window changes the trail. */
  trail: TrailEntry[];
  /** The agent's session working on it now ("in progress with Writer", and "Show in Rex"). */
  running: SessionRecord | null;
  /**
   * Its last session ended before the task was done, and none has started
   * since: that session, and the last line it wrote on the trail (its own
   * note), if any. Null once the task is done or dropped.
   */
  stopped: { session: SessionRecord; lastLine: TrailEntry | null } | null;
  /**
   * The agent the Start button names ("Start with Writer"): the agent the
   * task is handed to, else its suggested agent, else the agent of the
   * session in `stopped`, if this Mac has it (Batch 15), else for a task you
   * typed, a match of its words against what each agent is for, else
   * "claude" (plain Claude). An agent's name, as `who` holds it.
   */
  startWith: string;
  /**
   * The agents on this Mac, plain Claude first, as Start lists them: what
   * Who and Suggested agent offer (Batch 7, R-2).
   */
  agents: AgentChoice[];
  /**
   * What Start needs that this Mac lacks, as one plain line with where to
   * get it: Claude Code, Rex, or both in one line (Batch 14). Start is
   * greyed with it. Null or left out: nothing is missing.
   */
  startNeeds?: string | null;
  /**
   * Only on a task handed to an agent for later: false when nothing on this
   * Mac is known to run `tasks start-handoffs` on a schedule, so nothing
   * will start it (Batch 14). Left out otherwise.
   */
  handoffsStart?: boolean;
  /**
   * For a task you typed with nobody on it and no agent suggested, the agent
   * its words match, which Start offers: Suggested agent shows it as a guess
   * until you pick one (Batch 7, R-7). Null otherwise, and null when Start
   * offers the agent whose session stopped on it (Batch 15).
   */
  guess: string | null;
  /**
   * Only for a task waiting for your OK (Batch 4): the session that made it,
   * and the task that session was started for (null if it can't be read).
   * Null for any other task, for a task not made in a session the app
   * started, and when that session's record isn't among the latest 1000.
   * Who made it and when are on the task itself (origin, createdAt).
   */
  madeIn: { session: SessionRecord; startedFor: Pick<Task, "id" | "ref" | "title"> | null } | null;
  /**
   * The links in its notes, in order (Batch 9, item 8): web addresses, and
   * paths of files on this Mac that may open. None while it waits for your OK,
   * or while a run nobody watched has them off (below).
   */
  links: Link[];
  /**
   * True when its notes have links that are off because a run nobody watched
   * changed the task since you last edited it in the window or reopened it
   * (Batch 11, F12: src/links/unwatched.ts). The window says so where the
   * buttons go. Absent or false otherwise.
   */
  linksOff?: boolean;
  /**
   * True when Start opens fenced only because a run nobody watched asked a
   * decision about it (store.runTouched, B37-S6): the line above Start says
   * so. Absent or false otherwise.
   */
  askedByRun?: boolean;
}

/** A link in a task's notes: a web address, or a file on this Mac that opens for reading. */
export interface Link {
  kind: "web" | "file";
  /** Where it is in the task's notes: the characters from `start` up to `end`, which are the link's text. */
  start: number;
  end: number;
  /** Where it goes, whole: the web address as the browser gets it, or the file's full path. What openLink takes. */
  target: string;
  /** Where it goes, as the person reads it: the address as written, or the full path with their home folder as "~". */
  shown: string;
  /** "Corillo" for a Markdown file when Corillo is installed. Null: the browser, or the Mac's own app for the file's kind. */
  app: "Corillo" | null;
  /** Alone on its line: it also gets a button at the top of the task. */
  ownLine: boolean;
  /**
   * A document named alone on its line that isn't there (Batch 25, F-16):
   * the window shows it muted with "not found", gives it no button, and
   * never asks to open it. Absent for a link that may open.
   */
  gone?: boolean;
}

/** A change the window sends. Each one is a store call made as you in the window. */
export type Change =
  | { op: "add"; task: NewTask }
  /** Any part you can change, defer and due included. */
  | { op: "update"; id: TaskId; changes: TaskChanges }
  /** Put it just before `before` in the order of its day (null: after the others). Dragging up and down. */
  | { op: "move"; id: TaskId; before: TaskId | null }
  | { op: "finish"; id: TaskId; note?: string }
  | { op: "drop"; id: TaskId; note?: string }
  /**
   * Bring it back: open, or in progress with `inProgress` (undoing a finish
   * of a task in progress). With `takeBackNext`, it is undo of this
   * window's finish: the next one of a repeating task that finish made goes
   * too, unless someone touched it (store.restoreTask).
   */
  | { op: "restore"; id: TaskId; inProgress?: boolean; takeBackNext?: boolean };

export type ChangeResult =
  /** `before` is the task as it was (null for an add), so the window can undo the change. */
  | { ok: true; before: Task | null; task: Task }
  /** `message` is plain words for you. "failed" is something the store didn't expect. */
  | { ok: false; code: ErrorCode | "failed"; message: string };

/** The answer to an action that isn't a change to one task (Start, Show in Rex, Review's buttons). */
export type ActionResult =
  /**
   * `message`: a short line to show, if there is something to say ("Started
   * Writer in Rex"). `looked`: for Looks good and Clear all, the tasks they
   * cleared, so Command-Z can put them back; for "back-to-review", the ones
   * put back (Batch 10, F-2).
   */
  | { ok: true; message?: string; looked?: Looked[] }
  /**
   * `changed`: only for "approve-reminder", when the reminder changed since
   * the opened view showed it (nothing was sent; the view shows the new text),
   * and for a decision's "answer", when its words were replaced since (nothing was answered).
   */
  | { ok: false; code: ErrorCode | "failed"; message: string; changed?: boolean };

/** Review's buttons: "Finished by agents" ones that say you have looked, and "Approve". "Reopen" is a change (restore), and so is "Dismiss" (drop). */
export type ReviewAction =
  /** "Looks good": you have looked at what the agent did on this one. */
  | { op: "looks-good"; id: TaskId }
  /**
   * "Clear all": you have looked at all of them. `ids` are the group's tasks
   * as the window drew them: only those are cleared, so one that arrived
   * since stays (make-better M-11), along with marks too old to show.
   */
  | { op: "clear-all"; ids: TaskId[] }
  /**
   * Command-Z after Looks good or Clear all (Batch 10, F-2): the tasks they
   * cleared, as their answer gave them. Each goes back in Review if nothing
   * about it has changed since.
   */
  | { op: "back-to-review"; looked: Looked[] }
  /** "Approve" in "Waiting for your OK" (Batch 4): agents may act on it from now on. Only the window can. */
  | { op: "approve"; id: TaskId }
  /**
   * Approve on an opened reminder (Batch 34): send it to Reminders, where it
   * leaves Brega. `seen` is the updatedAt the opened view showed: refused if
   * it has changed since, so what goes is what you read. Can't be undone.
   */
  | { op: "approve-reminder"; id: number; seen: string }
  /** Dismiss a waiting reminder: it never goes. The notice's Undo is "undo-dismiss-reminder". */
  | { op: "dismiss-reminder"; id: number }
  /** The notice's Undo after Dismiss: the main process puts back what it kept of that one. */
  | { op: "undo-dismiss-reminder"; id: number };

/** Something the main process asks the window to do. */
export type WindowCommand =
  /** Open the quick-add box (the shortcut from any app, or the menu). */
  | "quick-add"
  /** Undo the window's last change. */
  | "undo"
  /** Put the keys in the search box. */
  | "search"
  /** macOS wouldn't give the app the quick-add keys (another app has them): say so, once. */
  | "keys-taken"
  | KeyCommand;

/**
 * Batch 9, item 11: the window's keys, as the menu items that show them
 * (src/renderer/keys/table.ts). The window acts on each key itself; the menu
 * sends these when the person picks the item with the pointer.
 */
export type KeyCommand =
  | "show-tasks"
  | "show-review"
  | "show-decisions"
  | "show-done"
  | "show-mine"
  | "show-agents"
  | "show-all"
  | "show-deferred"
  | "open-task"
  | "close-task"
  | "next-task"
  | "previous-task"
  | "start"
  | "mark-done"
  | "drop"
  | "looks-good"
  | "reopen"
  | "defer-tomorrow"
  | "defer-week"
  | "defer-day";

/**
 * Batch 11, G-10: what the Task menu's items have to act on. The window
 * tells the main process when it changes (never on every move), and the
 * menu greys what can't act (src/main/menu.ts).
 */
export interface TaskMenuState {
  /** A task is open in the pane. */
  open: boolean;
  /** A row in the list holds the keys. */
  row: boolean;
  /** What the items would act on (the open task, else that row) waits for the person's OK: nothing may change it (review, R-3). */
  waiting: boolean;
  /** The open task's Start is greyed, with why in the pane: its agent isn't on this Mac (Batch 13, L-4), or this Mac lacks Claude Code or Rex (Batch 14). */
  startOff: boolean;
  /** What the items would act on (the open task, else that row) is done or dropped: nothing changes it but Bring back (Batch 25, F-21). Left out: no. */
  finished?: boolean;
  /** The list shown has no row to open or move to (Batch 25, F-21). Left out: it has. */
  empty?: boolean;
  /** What the items would act on is in Review's "Finished by agents", with its Looks good and Reopen drawn (Batch 26, A-5). Left out: no. */
  review?: boolean;
}

/**
 * The Task menu's state as the main process keeps it: each fact yes only
 * when it is exactly `true`. The bridge and the main process both use it, so
 * a new fact can't be left out of one of them: the return type names every
 * field, so the compiler stops a fact that isn't copied here.
 */
export function menuStateOf(state: { readonly [K in keyof TaskMenuState]?: unknown }): Required<TaskMenuState> {
  return {
    open: state.open === true,
    row: state.row === true,
    waiting: state.waiting === true,
    startOff: state.startOff === true,
    finished: state.finished === true,
    empty: state.empty === true,
    review: state.review === true,
  };
}

/** What the window reaches as `window.tasks`. */
export interface WindowApi {
  /**
   * The list asked for. The View menu's ticks follow it, unless `aside`:
   * a read the window makes for its own use, not a list it shows (review B17-R1).
   */
  view(request: ViewRequest, aside?: boolean): Promise<View>;
  /** Null when there is no such task. */
  detail(id: TaskId): Promise<Detail | null>;
  change(change: Change): Promise<ChangeResult>;
  /** The agents Start can start: plain Claude first, then the agent files on this Mac. */
  agents(): Promise<AgentChoice[]>;
  /** Start `agent` on the task now, in a new tab in Rex (spec, "One click"). Picking another agent first is a change (its suggested agent). */
  start(id: TaskId, agent: string): Promise<ActionResult>;
  /** Bring the session's tab forward in Rex. */
  showInRex(sessionId: number): Promise<ActionResult>;
  /** "Looks good" and "Clear all" in Review. */
  review(action: ReviewAction): Promise<ActionResult>;
  /**
   * Open a link in the task's notes, for the person's click: `target` is the link's
   * own (Link.target). Refused unless the person's click or key press is in effect,
   * and unless it is still a link in the notes of a task not waiting for the person's OK.
   */
  openLink(id: TaskId, target: string): Promise<ActionResult>;
  /**
   * `fn` runs whenever something in the store changed, and when the day
   * changes. Not for a change this window made: it reloads once its own call
   * returns (src/main/ipc.ts). Returns a function that stops it.
   */
  onChanged(fn: () => void): () => void;
  /** `fn` runs when the main process asks the window to do something. Returns a function that stops it. */
  onCommand(fn: (command: WindowCommand) => void): () => void;
  /** Tell the menu what its Task items have to act on (Batch 11, G-10). Sent only when it changes. */
  menuState(state: TaskMenuState): void;
  /** The person opened this task: an agent's task loses its New mark for good (Batch 29). Nothing to wait for. */
  opened(id: TaskId): void;
  /** One decision, opened (Batch 36). Null when there is no such decision. */
  decision(id: DecisionId): Promise<DecisionDetail | null>;
  /** Your answer, "Change my answer", and the notice's Undo (Batch 36). */
  decide(action: DecisionAction): Promise<ActionResult>;
  /** Open one of a decision's files, for the person's click, as openLink does: checked again, and never for a run nobody watched. */
  openDecisionFile(id: DecisionId, target: string): Promise<ActionResult>;
}

/** The channels between the bridge and the main process. */
export const CHANNELS = {
  view: "tasks:view",
  detail: "tasks:detail",
  change: "tasks:change",
  agents: "tasks:agents",
  start: "tasks:start",
  showInRex: "tasks:show-in-rex",
  review: "tasks:review",
  openLink: "tasks:open-link",
  changed: "tasks:changed",
  command: "tasks:command",
  menuState: "tasks:menu-state",
  opened: "tasks:opened",
  decision: "tasks:decision",
  decide: "tasks:decide",
  openDecisionFile: "tasks:open-decision-file",
} as const;

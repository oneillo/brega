// The store: one SQLite file that holds every task, trail line and session
// record. The window, every connector and the command line open the
// same file at once.
//
// It uses node:sqlite (built into Node 24 and into the Node inside Electron
// 45), so there is nothing native to build and nothing to ship for it.
//
// Rules the store keeps, whoever calls it (each has a test in tests/store-*):
// - Every call that reads or changes a task takes the Actor, and checks it
//   with access.ts first. A refusal is a StoreError with a plain message.
// - The trail only grows. The database itself refuses to change or remove a
//   trail line (triggers), so not even a bug in this code can.
// - Where a task came from (its origin) is set when it is made and never
//   changes. The database refuses that too.
// - Nothing is removed for good: there is no call that deletes a task, and
//   the database refuses a DELETE. Dropping a task marks it dropped, and
//   restoring brings it back.
// - A task made by a session that ran with nobody watching
//   (access.makesWaitingTasks) is made waiting for your OK. That mark
//   is set when the task is made and only approving clears it; nothing sets
//   it again (the database refuses both a 0 to 1 change and a clear without
//   an approval time). Approving is not on this interface: it is its own
//   door, approve.ts, which only the window imports. A test checks that
//   nothing the command line or the connector loads can reach it.
// - A task an agent finishes or drops is marked for your eyes (toReview,
//   the Review tab's "Finished by agents"). Saying you have looked is the
//   window's door too, review.ts, kept apart in the same way. Bringing the
//   task back also clears the mark.
// - Only you arrange the order of your tasks (moveTask).
// - Which group a task is in on a given day, and the order within a group,
//   are written twice: as plain functions in groups.ts (the command line,
//   the connector) and as SQL in open.ts (GROUP_RANK, IN_GROUP_ORDER: the
//   window's groups and the list order). tests/store-groups-agree.test.ts
//   ties the groups together.
// - Every change is one short transaction (BEGIN IMMEDIATE), and a program
//   that finds the file busy waits its turn (WAL, busy timeout) rather than
//   failing. Only past the wait does it give up, with code "busy".
// - Every change adds a trail line saying who did it and what changed, in
//   plain words.
// - The file and its folder are readable by your user only.
// - A file from a newer version of the app is refused ("newer_file") and
//   left untouched. An older one is upgraded in place, one step at a time.
// - A file sealed when the tasks moved to a new folder (db.ts, SEALED) is
//   refused the same way, at open and at every write, with words that say
//   the tasks moved. Nothing here follows the move or takes the seal off.

import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { APP_ID } from "../name.ts";
import { mustSet, testSetting } from "../test-settings.ts";
import { underTest } from "../under-test.ts";
import type { Action } from "./access.ts";
import { copiesFolder } from "./db.ts";
import { createStore } from "./open.ts";
import {
  StoreError,
  type Actor,
  type By,
  type Moment,
  type NewTask,
  type SessionFilter,
  type SessionRecord,
  type Task,
  type TaskChanges,
  type TaskFilter,
  type TaskId,
  type TrailEntry,
} from "./types.ts";

export * from "./types.ts";
export * from "./groups.ts";
export type { Action };

export interface OpenOptions {
  /** The clock. Tests pass their own. Default: the real time. */
  now?: () => Date;
  /** How long a change waits for another program to finish with the file. Default 10 seconds. */
  busyTimeoutMs?: number;
}

export interface Store {
  /** The database file this store has open. */
  readonly file: string;
  close(): void;

  // Reading. A started session sees only its own task and the ones it added.

  /** The task, or a StoreError "not_found" / "not_allowed". */
  getTask(actor: Actor, id: TaskId): Task;
  /**
   * Tasks matching the filter, within what the actor may see: newest made
   * first, newest finished first, or in list order (filter.order). Open and
   * in-progress tasks deferred past today are left out unless
   * filter.deferred. The window's Tasks tab reads its groups through
   * tasks-tab.ts instead, by the SQL rule in open.ts (GROUP_RANK).
   */
  listTasks(actor: Actor, filter?: TaskFilter): Task[];
  /**
   * How many tasks listTasks would find for the filter, however many that
   * is: its limit and order don't count. Not for Review's filter
   * (filter.review), which throws.
   */
  countTasks(actor: Actor, filter?: TaskFilter): number;
  /** The task's trail, oldest first. */
  trail(actor: Actor, id: TaskId): TrailEntry[];
  /**
   * Where the task's words came from, for Start (src/launch/fence.ts): its
   * origin, or for the next one of a repeating task, which the app makes
   * with the last one's words, the origin of the first in its line. Read
   * only from what is set once (the origin, and which task came next),
   * never from the task's words. The app's own origin when the line leads
   * back to no task (an undone repeat brought back).
   */
  cameFrom(actor: Actor, id: TaskId): By;
  /**
   * Whether a run nobody watched ever changed the task, or one before it in
   * its repeat line, whose words the app copied into it (src/launch/fence.ts,
   * Batch 31's B31-R2). The same lines the window's "A run nobody watched
   * changed this task" reads, and they stay after your own edit. Read only
   * from the trail, which only grows, and which task came next, set once.
   */
  changedByRun(actor: Actor, id: TaskId): boolean;
  /**
   * Why changedByRun is true, or null: "changed" when a run nobody watched
   * changed it (or one before it in its repeat line), "asked" when the only
   * reason is a decision about it that such a run asked (B36-S6). Its words
   * are then untouched, so the fence and the window say so (B37-S6).
   */
  runTouched(actor: Actor, id: TaskId): "changed" | "asked" | null;
  /**
   * The open tasks an agent handed back to you that still wait for you
   * (Batch 12, item 7), each with who handed it back. Worked out from the
   * trail when read: a task stays here until you change it, it is started
   * again or handed off, or it is finished. Lines an agent adds since (a
   * note, a change, its session ending) don't take it off.
   */
  handedBack(actor: Actor): Map<TaskId, By>;
  /**
   * Hand-offs whose time has come: open, handed to an agent, start time
   * now or past, not waiting for your OK, tried fewer than two times.
   * Oldest start time first.
   */
  handoffsDue(actor: Actor): Task[];

  // Changing. Each returns the task as it now is.

  /**
   * Make a task, at the top of its day. It is waiting for OK if
   * access.makesWaitingTasks(actor).
   */
  addTask(actor: Actor, task: NewTask): Task;
  /**
   * Change title, notes, dates, repeat, who or suggested agent. Setting who
   * hands nothing off. A task whose due day changes goes to the top of its
   * new day.
   */
  updateTask(actor: Actor, id: TaskId, changes: TaskChanges): Task;
  /** Mark it in progress (an agent starting on it). */
  startWork(actor: Actor, id: TaskId): Task;
  /** Add a line to its trail: an agent's note on what it did. */
  addTrailLine(actor: Actor, id: TaskId, text: string): TrailEntry;
  /**
   * Mark it done, with an optional note of what was done, and who did it
   * (finishedBy). Done by an agent, it is marked for your eyes
   * (toReview).
   *
   * A repeating task makes its next one in the same change, whoever
   * finishes it, on the day repeat.ts works out. The next one has its
   * title, notes, repeat and suggested agent; it is yours, and the agent
   * that had the old one becomes its suggested agent. The app makes it, at
   * the top of its day, never marked for Review, and waiting for the person's OK if
   * the old one was. Both trails say so: the old one's last line (kind
   * "next") names the new one and its day. A task makes its next one once:
   * finished again after it was brought back, it makes none, unless the
   * window's undo took that next one back (restoreTask, takeBackNext).
   * Monthly and yearly, the next one keeps the day of the month it was
   * given: the 31st is the last day of a shorter month, then the 31st again.
   */
  finishTask(actor: Actor, id: TaskId, note?: string): Task;
  /** Mark it dropped, as finishTask does done. Dropping a repeating task ends it: no next one. It stays, and restoreTask brings it back. */
  dropTask(actor: Actor, id: TaskId, note?: string): Task;
  /**
   * Bring a done or dropped task back to open: no longer finished by anyone,
   * and out of Review. With `inProgress`, back to in progress instead (the
   * window undoing a finish of a task that was in progress).
   *
   * With `takeBackNext` (only the window's undo of its own finish; anyone
   * else is refused): the next one that finish made goes too, dropped by the
   * app with a line saying why, if nobody has touched it since it was made,
   * and finishing the task again makes a next one again. A next one someone
   * touched stays. The task's trail says which (repeat.ts, nextUndone).
   */
  restoreTask(actor: Actor, id: TaskId, options?: { inProgress?: boolean; takeBackNext?: boolean }): Task;
  /**
   * Put an open task just before `before` in the order of its day (the
   * tasks with the same due day), or after all the others of its day when
   * `before` is null. Only you arrange your tasks (access.ts). The two
   * must be due on the same day: to move a task to another day, change its
   * due day first. Adds no trail line: the order says nothing about the
   * task itself.
   */
  moveTask(actor: Actor, id: TaskId, before: TaskId | null): Task;
  /**
   * Hand it to an agent, to start at `at` (default now). Sets who and the
   * start time. Only you handing it off sets its tries back to 0.
   */
  handOff(actor: Actor, id: TaskId, agent: string, at?: Date): Task;
  /** Give it back to you with the reason: who becomes you, the hand-off is cleared, status open. Its tries are kept. */
  handBack(actor: Actor, id: TaskId, reason: string): Task;

  // The sessions the app starts: Start in the window, and hand-offs
  // (src/launch/). The connector and the command line look them up.

  /**
   * Record a session about to start on a task. Whether it is attended comes
   * from the actor (access.startsAttended), never from the caller. The task
   * becomes in progress with `who` set to the agent, its hand-off start time
   * is cleared, and if it had one, a hand-off's try is counted. Returns the
   * record and its token, a long random string: the starter puts it in the
   * session's environment (SESSION_TOKEN_ENV) and in its connector's. Only a
   * hash of it is kept.
   *
   * One session at a time: refused with "running" while another session on
   * the task hasn't ended. (A session whose pane is gone without ending is
   * ended by the launcher first, as the app.)
   *
   * With `handoff`, it is the start of a hand-off whose time has come, and it
   * is checked inside this same transaction that it still is (store
   * .handoffsDue's rules, for this agent): otherwise "not_due", and nothing
   * changes. So two starters (two heartbeat ticks, or a tick and Start in
   * the window) never both start one hand-off.
   */
  startSession(actor: Actor, taskId: TaskId, agent: string, options?: { handoff?: boolean }): { session: SessionRecord; token: string };
  /** The session whose token this is, or null. */
  sessionByToken(token: string): SessionRecord | null;
  /**
   * Note where a session runs (Rex's ID for its pane), once. Only you
   * and the app may (the launcher runs as one or the other); a session
   * can't move itself. Adds no trail line.
   */
  setSessionPlace(actor: Actor, sessionId: number, place: string): SessionRecord;
  /**
   * Session records, newest started first. A started session sees only its
   * own. The window uses them for what is running now; the launcher for
   * sessions whose pane is gone, and the hand-offs for their daily cap.
   */
  sessions(actor: Actor, filter?: SessionFilter): SessionRecord[];
  /**
   * Mark a session ended (a session may end only itself). Ending it twice
   * changes nothing. If its task is still in progress, the session left it
   * unfinished, and the task goes back:
   * - Who was changed while it ran: open, with Who and any hand-off left as
   *   they are (M-7);
   * - started for a hand-off that has been tried fewer than two times: to
   *   be tried once more, due now, with the same agent;
   * - otherwise: to you (who becomes you, open), as handing it back does.
   * The trail says which. The app says why on the same line (its `why`).
   */
  endSession(actor: Actor, sessionId: number): SessionRecord;

  // Copies.

  /**
   * Copy the whole file, safely while others use it, to
   * `<folder>/tasks-YYYY-MM-DD.db` for today, unless today's copy is already
   * there. Then keep the newest `keep` copies (default 14) and remove the
   * rest. Returns the copy made, or null if today's was already there.
   */
  makeDailyCopy(folder?: string, keep?: number): string | null;

  /** The clock this store uses, as a Moment. */
  now(): Moment;

  /**
   * A number that changes when another program (a connector, the command
   * line, another store) writes to the file. Changes made through this store
   * itself don't change it. The window asks for it about once a second, to
   * show agents' changes without a refresh button.
   */
  dataVersion(): number;
}

/**
 * The folder that holds the database and its copies, named by the app's ID.
 * Fixed: it never depends on the app's name. (It moved once, with the ID,
 * in Batch 19.) A test setting points it elsewhere for tests and trial runs
 * (test-settings.ts), never in the app people install.
 * Under the test runner (NODE_TEST_CONTEXT is set, in `env` or in this
 * program's own environment) it refuses to give the real folder, so no test
 * can reach your real tasks by forgetting to set it, or by passing an
 * environment of its own.
 */
export function dataFolder(env: NodeJS.ProcessEnv = process.env): string {
  const set = testSetting(env, "dataDir");
  if (set) return set;
  if (underTest(env)) {
    throw new StoreError("not_allowed", mustSet("dataDir", "a throwaway folder"));
  }
  return join(homedir(), "Library", "Application Support", APP_ID);
}

/** The database file in a data folder. */
export const databaseFile = (folder: string) => join(folder, "tasks.db");

// Where the daily copies go in a data folder: written once, in db.ts.
export { copiesFolder };

/**
 * Open (and make, or upgrade, if need be) the database file. Makes its
 * folder if missing. Its daily copies go to copiesFolder(the file's folder)
 * unless makeDailyCopy is given another.
 */
export function openStore(file: string, options: OpenOptions = {}): Store {
  return createStore(file, options, copiesFolder(dirname(file)));
}

/** Open the database in the data folder the environment names (see dataFolder). */
export function openDefaultStore(env: NodeJS.ProcessEnv = process.env, options: OpenOptions = {}): Store {
  return openStore(databaseFile(dataFolder(env)), options);
}

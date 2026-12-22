// What each tab holds (spec, "What you see"), built from the store for the
// window. Which group a task is in, and the order inside a group, come from
// the store's read (GROUP_RANK, the SQL in src/store/open.ts). The command
// line and the connector use timeGroup (src/store/groups.ts) instead;
// tests/store-groups-agree.test.ts checks the two give the same group.
import {
  isDeferred,
  today as todayOf,
  type Actor,
  type By,
  type Day,
  type SessionRecord,
  type Store,
  type Task,
  type TaskFilter,
  type TaskId,
} from "../store/index.ts";
import { waitingReminders, type ShownWaiting } from "../store/approve.ts";
import { LIMITS } from "../store/inputs.ts";
import { agentMade, openedAmong } from "../store/opened.ts";
import { readTasksTab } from "../store/tasks-tab.ts";
import { parseTaskRef, type WaitingReminder } from "../store/types.ts";
import { NO_LISTS, type ChosenLists } from "../reminders/types.ts";
import type { DoneDayKey, Group, GroupKey, ReminderRow, Row, View, ViewRequest, Whose } from "../window/contract.ts";
import { decisionCount, decisionsTab } from "./decisions.ts";
import { whatTheAgentDid } from "./review.ts";

/**
 * How many open tasks the window takes at most: the most the store gives at
 * once. On the Tasks tab they are shared out between the groups, a floor
 * for each and the rest in list order (Batch 27, Part A: store/tasks-tab.ts,
 * shares), so every group shows. A group with more says how many it has in all, and the view says so.
 */
export const OPEN_LIMIT = LIMITS.listMax;
/** How many done tasks the Done tab takes at most, and how many tasks a search does. */
export const FINISHED_LIMIT = 200;

/** A row leaves the notes out: they can be long, and only the detail pane, which fetches the task whole, shows them. */
const rowOf = (task: Task, today: string, running: Map<number, SessionRecord>, handed: Map<TaskId, By>): Row => {
  const { notes: _, ...rest } = task;
  return { ...rest, deferred: isDeferred(task, today), running: running.get(task.id) ?? null, handedBack: handed.get(task.id) ?? null, opened: false };
};
/** "HH:MM" of the Mac's own clock at `now`. */
const clockTime = (now: Date) => `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

/**
 * Whether a waiting reminder's time has passed (Batch 34): its day is before
 * today, or it is today and its time is before now. A day with no time
 * passes only once that day is over.
 */
export function reminderPassed(reminder: Pick<WaitingReminder, "day" | "time">, now: Date): boolean {
  if (reminder.day === null) return false;
  const today = todayOf(now);
  if (reminder.day !== today) return reminder.day < today;
  return reminder.time !== null && reminder.time < clockTime(now);
}

/**
 * A waiting reminder as Review's row and opened view show it (Batch 34): its
 * list by the name Settings keeps, while Settings still names the list it
 * was added for; the title of the task its run was started for.
 */
function reminderRow(store: Store, actor: Actor, reminder: ShownWaiting, lists: ChosenLists, now: Date): ReminderRow {
  const kept = lists[reminder.role];
  let startedFor: string | null = null;
  try {
    startedFor = store.getTask(actor, reminder.taskId).title;
  } catch {
    // Gone or unreadable: the opened view leaves that line out.
  }
  return {
    id: reminder.id,
    title: reminder.title,
    note: reminder.note,
    day: reminder.day,
    time: reminder.time,
    role: reminder.role,
    listName: kept !== null && kept.id === reminder.listId ? kept.name : null,
    by: reminder.by,
    startedFor,
    createdAt: reminder.createdAt,
    updatedAt: reminder.updatedAt,
    sendFailure: reminder.sendFailure,
    staleSend: reminder.staleSend,
    passed: reminderPassed(reminder, now),
  };
}

/** A group, with how many it has in all: its rows, unless the store counted more. */
const group = (key: GroupKey, rows: Row[], total = rows.length): Group => ({ key, rows, total });

/**
 * Done's groups (Batch 12, item 5): one for each day a task was done or
 * dropped on, the person's own day on the Mac as Tasks' groups are, newest first,
 * each in the order the rows came (newest finished first). Only days that
 * have tasks.
 */
function byDay(rows: Row[]): Group[] {
  const days = new Map<Day, Row[]>();
  for (const row of rows) {
    // A task finished before the moment was kept: the day it last changed.
    const day = todayOf(new Date(row.finishedAt ?? row.updatedAt));
    const rowsOfDay = days.get(day);
    if (rowsOfDay) rowsOfDay.push(row);
    else days.set(day, [row]);
  }
  return [...days]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([day, rowsOfDay]) => group(`done:${day}` satisfies DoneDayKey, rowsOfDay));
}

/** The task a search names by its ID ("T-43", "t-43", "43"), or null when it names none, or none that is there. */
function namedTask(store: Store, actor: Actor, search: string): Task | null {
  const id = parseTaskRef(search);
  if (id === null) return null;
  try {
    return store.getTask(actor, id);
  } catch {
    return null;
  }
}

/**
 * Build what the window shows for `request`, as `actor` (you in the
 * window), on the day `now` falls on. It runs on every change, so it reads
 * only what the tab needs: finished tasks only for Done, and Review's from
 * their mark rather than from every task ever finished. The Mac's region is
 * added by ipc.ts, which has Electron.
 *
 * `lists` reads the two Reminders lists as Settings keeps them (Batch 34),
 * for the names on Review's waiting reminders: only read when one waits.
 */
export function buildView(store: Store, actor: Actor, request: ViewRequest, now: Date, lists: () => ChosenLists = () => NO_LISTS): Omit<View, "region"> {
  const view = viewOf(store, actor, request, now, lists);
  // Which of the agents' tasks you have opened (Batch 29): the rest are New. Only read when there are some.
  const rows = view.groups.flatMap((g) => g.rows).filter((row) => agentMade(row));
  const opened = openedAmong(store, [...new Set(rows.map((row) => row.id))]);
  for (const row of rows) row.opened = opened.has(row.id);
  return view;
}

function viewOf(store: Store, actor: Actor, request: ViewRequest, now: Date, lists: () => ChosenLists): Omit<View, "region"> {
  const today = todayOf(now);
  // The sessions working on tasks now: one at a time per task (the store's rule).
  const running = new Map(store.sessions(actor, { live: true, limit: OPEN_LIMIT }).map((s) => [s.taskId, s] as const));
  // Which open tasks an agent handed back, for the lists that show open tasks (Batch 12, item 7).
  const handed = "search" in request || request.tab === "tasks" ? store.handedBack(actor) : new Map<TaskId, By>();
  const row = (task: Task, day: string) => rowOf(task, day, running, handed);
  // What sits on the Tasks tab (open, not waiting for your OK) and what waits
  // in Review are read apart, so no number of waiting tasks can push yours
  // off the list or zero its counts (security review, W-4).
  const tasksTab = { status: ["open", "in_progress"], deferred: true, waiting: false } satisfies TaskFilter;
  const waiting = store.listTasks(actor, { status: ["open", "in_progress"], deferred: true, waiting: true, limit: OPEN_LIMIT });
  const finishedByAgents = store.listTasks(actor, { status: ["done", "dropped"], order: "finished", review: today, limit: OPEN_LIMIT });
  // Reminders a run nobody watched added, waiting beside the tasks (Batch 34): counted on the Review tab wherever the window is.
  const reminders = waitingReminders(store, actor);
  // The Tasks tab's groups, each read on its own, OPEN_LIMIT in all shared
  // out between them, each with its total counted by the store, so a long
  // Past due never leaves the later groups empty (Batch 27, Part A; M-3 for
  // every group). On the other tabs, only the counts.
  // Each count is what that position of the switch shows: with Show deferred
  // on, the deferred tasks too (Batch 13, L-12). Only of the Tasks tab's own
  // filter, so a task waiting for your OK is never counted here (W-4).
  // Counted by the store, not from the rows, so past OPEN_LIMIT they are of
  // every task (Batch 20, F-4).
  const onTab = !("search" in request) && request.tab === "tasks" ? request : null;
  // A task an agent handed back is read first in a group too big to hold whole, so it is never left out (spec, T13).
  const tab = readTasksTab(store, actor, { whose: onTab?.whose ?? null, showDeferred: onTab?.showDeferred ?? false }, today, OPEN_LIMIT, [...handed.keys()]);
  const whoseCounts: Record<Whose, number> = tab.counts;
  // No tasks of any kind: only then are the deferred ones and Done asked, for one.
  const firstRun =
    whoseCounts.all === 0 &&
    waiting.length === 0 &&
    store.countTasks(actor, tasksTab) === 0 &&
    store.listTasks(actor, { status: ["done", "dropped"], limit: 1 }).length === 0;
  // The Decisions tab (Batch 36): read whole on that tab, only counted on the others. Never part of firstRun: a decision isn't a task.
  const decisions = !("search" in request) && request.tab === "decisions" ? decisionsTab(store, actor, now) : null;
  const base = { request, today, whoseCounts, reviewCount: waiting.length + reminders.length + finishedByAgents.length, decisionCount: decisions?.count ?? decisionCount(store, actor), firstRun };

  if ("search" in request) {
    // Open matches first, in the Tasks tab's order, then done and dropped
    // ones, newest finished first, and the cut after that order, so a long
    // history never pushes a past-due match out (Batch 17, item 1).
    // One more than it shows, to know whether there is more (Batch 20, F-4).
    const words = store.listTasks(actor, { status: ["open", "in_progress", "done", "dropped"], deferred: true, text: request.search, order: "list", limit: FINISHED_LIMIT + 1 });
    // A search that is a task's ID (T-43, t-43, 43) finds that task first,
    // whatever its state, then the tasks with those words (feedback 2026-11-22:
    // an agent names a task by its ID).
    const named = namedTask(store, actor, request.search);
    const found = named === null ? words : [named, ...words.filter((t) => t.id !== named.id)];
    return { ...base, groups: [group("found", found.slice(0, FINISHED_LIMIT).map((t) => row(t, today)))], more: found.length > FINISHED_LIMIT };
  }
  switch (request.tab) {
    case "tasks": {
      // Each group in its own order (compareInGroup, which the store's read keeps), but
      // for a task handed back in a group held in part: read first, as the page draws it.
      const groups = tab.groups.map((g) => group(g.key, g.tasks.map((t) => row(t, today)), g.total));
      // More than the window was given: a group with more than it holds.
      return { ...base, groups, more: groups.some((g) => g.total > g.rows.length) };
    }
    case "review": {
      // Newest first, as the waiting tasks come (the store's order by when each was made).
      const chosen = reminders.length > 0 ? lists() : NO_LISTS;
      const waitingReminderRows = reminders
        .map((r) => reminderRow(store, actor, r, chosen, now))
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : b.id - a.id));
      const waitingRows = waiting.map((t) => row(t, today));
      return {
        ...base,
        groups: [
          { ...group("waiting", waitingRows, waitingRows.length + waitingReminderRows.length), reminders: waitingReminderRows },
          // Each with what the agent said it did (item 3 of Batch 3: src/main/review.ts).
          group("finished", finishedByAgents.map((t) => ({ ...row(t, today), summary: whatTheAgentDid(store, actor, t) }))),
        ],
        more: false,
      };
    }
    case "decisions":
      // Open ones by name, then "Closed this week" (src/main/decisions.ts). No task groups: a decision isn't a task.
      return { ...base, groups: [], decisionGroups: decisions!.groups, closedThisWeek: decisions!.closed, more: false };
    case "done": {
      const finished = store.listTasks(actor, { status: ["done", "dropped"], order: "finished", limit: FINISHED_LIMIT + 1 });
      return { ...base, groups: byDay(finished.slice(0, FINISHED_LIMIT).map((t) => row(t, today))), more: finished.length > FINISHED_LIMIT };
    }
  }
}

// The lists: the three tabs, the Tasks tab's switch and groups, the rows, and
// a task's facts (spec, "What you see"). The words are in words.ts, the look
// in lists.css. The trail under the facts is src/renderer/trail/'s, and what
// agents did and are doing (Review's finished rows with their buttons, a row
// an agent is working on now) is added to the rows by src/renderer/agents/
// right after they are drawn.
//
// What editing (src/renderer/edit/, item 3) counts on, so keep it:
// - Each group is <section class="group" data-group="<GroupKey>"> with its
//   rows in <ol class="rows">. Dropping a task on a group's section changes
//   its date.
// - Each row is <li class="row" data-task-id="<id>" draggable="true">, with
//   aria-selected="true" (and aria-current, for VoiceOver) when it is the one
//   open in the detail pane. It holds
//   an <input type="checkbox" class="row-done"> (checked when done; on a
//   dropped task, a mark of its own that brings it back, a button to
//   VoiceOver), in a 28-pixel
//   <span class="row-tick">, then <div class="row-main"> with the title and
//   its quiet words (<span class="row-meta">). Editing handles that box and
//   dragging; the lists only draw them.
// - Clicking a row (not its box) opens it: shell.select(id).
// Also, from the lists:
// - A group with no tasks has the class "empty" and is hidden, except while
//   a task is being dragged (#view has the class "dragging" from dragstart to
//   dragend), so an empty Today can still take a dropped task. The list
//   isn't redrawn during a drag: a change that arrives then is drawn after.
// - A closed group's <ol class="rows"> is there but empty.
// - Up and down arrows move between rows, and stop on a closed group's
//   heading and the "N more" line too, so Return opens them (Batch 11, G-8:
//   arrowStops), in Done's days as in Tasks' groups. Return opens the row
//   the keys are on, and Escape closes the detail pane. Other keys are left
//   to editing.
// - The groups are one Tab stop (Batch 13, item 1, a change to how the person works:
//   toStop): the open task's row, else where the keys were last in them,
//   else the first thing the arrows stop on. Right after it, Tab reaches its
//   own buttons (a row's Dismiss, Looks good, Reopen or Show in Rex; a group
//   name's "Show fewer"), then leaves the list. Nothing else in the groups is
//   a Tab stop: the arrows reach it, and Left goes from a row to its group's
//   name (to open or close it, or Review's Clear all). A row's tick box is
//   pressed with Space on its row (src/renderer/keys/). The bar above the
//   groups (the switch, Show deferred) keeps its own stops.
// - Done is in a group for each day (Batch 12, item 5), which close and stop
//   at seven as Tasks' groups do. Days older than a week start closed.
// - In Review, when a redraw puts another row or button under the resting
//   pointer, a click at that spot is ignored for SETTLE_MS, unless the
//   pointer moved first (security review, W-1): it was meant for what was
//   there before.
//
// - A change made outside the window (an agent, the command line) to a row in
//   sight on the Tasks tab is told in one short notice for a burst, and a row
//   an agent added has a "New" mark until it is opened (Batch 26, A-1, a
//   change to how the person works: tellOutside). The notice is worked out
//   from the views the page already gets. Which tasks the person opened is kept
//   in the tasks file (Batch 29), so the mark stays across restarts.
//
// - A reminder waiting for the person's OK (Batch 34) is a row of its own kind
//   in Review's "Waiting for your OK", among the tasks by when it came:
//   <li class="row row-reminder" data-reminder-id="<id>">, with no box to
//   tick or drag, its mark ("For Reminders"), its list, its day and time, and
//   a failed send's reason under its title. The arrows, Tab, Return and
//   Escape treat it as any row; Return or a click opens it in the pane
//   (shell.openReminder, drawn by src/renderer/waiting/reminders.ts).
//
// - The Decisions tab (Batch 36) has no task rows: its groups and rows are
//   decision-rows.ts's (<li class="row row-decision" data-decision-id="<id>">),
//   and the arrows, Tab, Return, Escape and Left treat them as any row.
//   Return or a click opens one in the pane (shell.openDecision, drawn by
//   src/renderer/decisions/).
//
// Everything a task holds is put in the page as text (textContent), never as
// HTML: an agent may have written it.
import { addDays, GROUP_NAMES, repeatWords, TIME_GROUPS, type TimeGroup } from "../../store/groups.ts";
import type { By } from "../../store/types.ts";
import type { Group, GroupKey, ReminderRow, Row, TabKey, View, ViewRequest, Whose } from "../../window/contract.ts";
import { drawAgentParts, ownSessionChip } from "../agents/index.ts";
import { make } from "../edit/dom.ts";
import { outsideWords, type Outside } from "../edit/notices.ts";
import { drawWaitingParts, SETTLE_MS } from "../waiting/index.ts";
import { FOR_REMINDERS, listWords, notSentWords, reminderRowName, roleWords, STALE_SEND_LINE, TIME_PASSED, whenWords } from "../waiting/words.ts";
import { keysNowhere, landOn, lastInput } from "../keys/land.ts";
import { keyWords, QUICK_ADD_KEYS } from "../keys/table.ts";
import type { Shell } from "../shell/shell.ts";
import { pastInSentence } from "../trail/words.ts";
import { holdAnswers } from "../decisions/index.ts";
import { holdApprove } from "../waiting/reminders.ts";
import { decisionsTabName, DECISIONS_TAB } from "../decisions/words.ts";
import { decisionGroupOpen, drawDecisionList, isDecisionGroup, setDecisionGroupOpen } from "./decision-rows.ts";
import { chevron as groupChevron } from "../shell/marks.ts";
import {
  agentColour,
  agentName,
  backWords,
  BRING_BACK,
  byName,
  finishedBy,
  dayOfMoment,
  dayWords,
  doneDay,
  dueWords,
  EMPTY_DONE,
  EMPTY_FOUND,
  EMPTY_REVIEW,
  EMPTY_TASKS,
  firstRunWords,
  FEWER,
  forTask,
  fullTime,
  GROUP_HEADINGS,
  groupHeading,
  groupName,
  HANDED_BACK,
  handedBackWords,
  MARK_DONE,
  MORE_THAN_SHOWN,
  moreWords,
  notHeldWords,
  reviewTabName,
  REVIEW_HOLDS,
  rowName,
  statusName,
  taskCount,
  timeWords,
  waitingGroupName,
  WHOSE_NAMES,
  type RowFacts,
} from "./words.ts";

/**
 * How many tasks an open group shows before its "N more" line (spec, T13).
 * The one place this number is set.
 */
export const SHOWN_IN_GROUP = 7;

/** The Tasks tab's groups that are open when the window starts; the later ones are one line each. */
const OPEN_AT_START: readonly GroupKey[] = ["past_due", "today"];

/** Done's days that start open (Batch 12, item 5): today and the six before it, a week. Older ones start closed. */
export const DONE_OPEN_DAYS = 7;

/** Where the switch's position is kept between launches (the window's own storage, in the app's data folder). */
export const WHOSE_KEY = "tasks.whose";

/**
 * A row the person ticked a moment ago (F-14): where it was, so it stays drawn there
 * after its finish has gone in and taken it out of the list, until its
 * moment is over (src/renderer/edit/rows.ts). Unticked while a second tick
 * takes the finish back.
 */
interface Kept {
  row: Row;
  group: GroupKey;
  /** Its place in its group. */
  at: number;
  /** The list it was ticked in: in another (a tab, a search) it isn't drawn. */
  drawnFor: string;
  ticked: boolean;
}

/** The window's own state: none of it is in the store, and only the switch's position outlives the window. */
const lists = {
  open: new Set<GroupKey>(OPEN_AT_START),
  /** Done's days the person opened or closed themselves; the rest are as they start (DONE_OPEN_DAYS). */
  doneOpen: new Map<GroupKey, boolean>(),
  /** Open groups showing all their tasks, after a click on "N more". */
  expanded: new Set<GroupKey>(),
  showDeferred: false,
  /** The request the view was last drawn for: a new one starts at the top. */
  drawnFor: "",
  dragging: false,
  /** A change arrived during a drag: draw it when the drag ends. */
  drawAfterDrag: false,
  /** The tab last in front: it stays in front while a search it started shows (Batch 10, F-35). */
  lastTab: "tasks" as TabKey,
  /** Tasks ticked a moment ago, kept where they were drawn until their moment is over (F-14, src/renderer/edit/rows.ts). */
  ticking: new Map<number, Kept>(),
  /** A task the person just added, whose group's heading is lit for a moment if it can't be seen (F-3), and brought into view once. */
  added: null as { id: number; at: number; seen: boolean } | null,
  /**
   * Where the open task's row was, when it left the list while it had the
   * keys (F-4): the keys wait in the list itself, on no row, until the person moves
   * them. Down then goes to the row now in its place, Up to the one above.
   */
  gap: null as number | null,
  /**
   * Where the keys go once the list drawn for `for` (a request) is drawn, if
   * nothing has them then (keysBack). `late`: checked once the whole window
   * is drawn, as the task the keys were in may close with it (keysBackIfLost).
   */
  landing: null as { for: string; were: KeysWere | null; late?: true } | null,
  /**
   * The focus key of where the keys (or the pointer) were last in the groups,
   * so a redraw keeps the one Tab stop there (toStop). Only where they went:
   * never the first row a redraw fell back on (review of Batch 13, R-1). A
   * list asked for afresh forgets it.
   */
  stop: null as string | null,
  /** The tasks opened in this window: their New mark is gone at once, before the tasks file says so (Batch 29). */
  opened: new Set<number>(),
  /** The view drawn last, and when: what a change made outside the window is held against (A-1). */
  look: null as { view: View; at: number } | null,
  /** The changes the notice showing tells of, while it shows: changes close together are told in one notice (A-1). */
  burst: null as { changes: Map<number, Outside>; reviewFrom: number; said: string; at: number } | null,
};

/** How long a heading stays lit after a task the person added went into its group unseen (F-3): in step with lists.css. */
export const LIT_MS = 2_000;

/**
 * How long a click is ignored at the spot where Review's list just moved
 * under the pointer (security review, W-1). A task arriving at the top
 * pushes every row down, so a click already on its way would land on a row
 * the person never saw. The same pause as the open task's Approve (src/renderer/waiting/).
 */
export { SETTLE_MS };

/** Where the pointer last was over the list. */
const pointer = { x: 0, y: 0, over: false };
/** A click at this spot before this moment is ignored: what was under the resting pointer there changed. */
let settling: { until: number; x: number; y: number } | null = null;

/** What is under a spot in the list: its focus key ("row:5", "dismiss:5", "looks-good:3"), or null. */
const keyAt = (x: number, y: number) => (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>("[data-focus-key]")?.dataset.focusKey ?? null;

const WHOSE: readonly Whose[] = ["mine", "agents", "all"];
const isWhose = (value: unknown): value is Whose => WHOSE.includes(value as Whose);

function rememberedWhose(): Whose {
  try {
    const kept = localStorage.getItem(WHOSE_KEY);
    if (isWhose(kept)) return kept;
  } catch {
    // No storage: start on Mine.
  }
  return "mine";
}

function rememberWhose(whose: Whose): void {
  try {
    localStorage.setItem(WHOSE_KEY, whose);
  } catch {
    // No storage: the switch starts on Mine next time.
  }
}

/**
 * On the Tasks tab, a task an agent handed back comes first in its group
 * (Batch 25, F-1, a change to how the person works), in the order the store
 * gives them, so "N more" never hides the one task waiting on the person's
 * answer. The rest keep their order. Once the person changes it, the mark
 * goes and it is back in its place. The shell keeps the view in this order
 * (shell.ts), so the rows, the keys and dragging all see the order drawn.
 */
export function handedBackFirst(view: View): View {
  if (!("tab" in view.request) || view.request.tab !== "tasks") return view;
  const waitsOnYou = (row: Row) => row.handedBack != null && row.status === "open";
  return {
    ...view,
    groups: view.groups.map((group) => (group.rows.some(waitsOnYou) ? { ...group, rows: [...group.rows.filter(waitsOnYou), ...group.rows.filter((row) => !waitsOnYou(row))] } : group)),
  };
}

/** Where the window starts: Tasks, with the switch where the person left it, deferred tasks hidden. */
export function firstRequest(): ViewRequest {
  return { tab: "tasks", whose: rememberedWhose(), showDeferred: false };
}

/** The Tasks tab as the person left it in this window. */
function tasksRequest(shell: Shell): ViewRequest {
  const now = shell.state.request;
  if ("tab" in now && now.tab === "tasks") return now;
  return { tab: "tasks", whose: rememberedWhose(), showDeferred: lists.showDeferred };
}

const tabOf = (request: ViewRequest): TabKey | null => ("tab" in request ? request.tab : null);

/** The Tasks tab's groups by time. */
const isTimeGroup = (key: GroupKey) => (TIME_GROUPS as readonly GroupKey[]).includes(key);

/** The groups that close and stop at seven: Tasks' groups by time, and Done's days (Batch 12, item 5). */
const closes = (key: GroupKey) => isTimeGroup(key) || doneDay(key) !== null;

/** Whether a group that closes is open: as the person left it, else as it starts. */
function isOpen(key: GroupKey, today: string): boolean {
  const day = doneDay(key);
  if (day === null) return lists.open.has(key);
  return lists.doneOpen.get(key) ?? day > addDays(today, -DONE_OPEN_DAYS);
}

/** Open or close a group, at the person's click. Closed, it goes back to its first seven. */
function setOpen(key: GroupKey, open: boolean): void {
  if (doneDay(key) !== null) lists.doneOpen.set(key, open);
  else if (open) lists.open.add(key);
  else lists.open.delete(key);
  if (!open) lists.expanded.delete(key);
}

/** A day or moment as a <time>, so what it says and the date it means are both there. */
function timeEl(className: string, datetime: string, words: string, title?: string): HTMLTimeElement {
  const el = make("time", className, words);
  el.dateTime = datetime;
  if (title) el.title = title;
  return el;
}

/** Corillo's chevron: a 12-pixel mark, lines 1.5 pixels wide with round ends (shell/marks.ts). */
const chevron = () => groupChevron();

// Keeping the keys where they were across a redraw -------------------------------

/** What has the keys inside `root`, so a redraw can give them back. */
function focusIn(root: HTMLElement): { key: string; row: string | null; index: number } | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !root.contains(active)) return null;
  const key = active.closest<HTMLElement>("[data-focus-key]")?.dataset.focusKey;
  if (!key) return null;
  const row = active.closest<HTMLElement>(".row");
  const index = row ? [...root.querySelectorAll(".row")].indexOf(row) : -1;
  return { key, row: row?.dataset.focusKey ?? null, index };
}

/**
 * `settle`: in Review, where the row's own buttons (Looks good, Reopen,
 * Dismiss) and Space take a task out of the list, the keys settle on the row
 * now in its place, so a quick second press acts on nothing there (B40-1).
 */
function giveFocusBack(root: HTMLElement, was: ReturnType<typeof focusIn>, settle = false): void {
  if (!was) return;
  const find = (key: string) => root.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`);
  let el = find(was.key) ?? (was.row ? find(was.row) : null);
  let gone = false;
  if (!el && was.index >= 0) {
    // The task left the list (finished, say): the keys go to the row now in its place.
    const rows = root.querySelectorAll<HTMLElement>(".row");
    el = rows[Math.min(was.index, rows.length - 1)] ?? null;
    gone = true;
  }
  if (el?.matches(STOPS) && el.closest(".group")) toStop(root, el);
  if (gone && settle) {
    landOn(el, { settle: SETTLE_MS, scroll: false });
    return;
  }
  el?.focus({ preventScroll: true });
}

// The groups' one Tab stop (Batch 13, item 1) -------------------------------------

/**
 * What can take the keys in the groups: the rows, their boxes and buttons,
 * and the groups' own buttons (a name, "N more", "Show fewer", Clear all).
 * The bar above them (the switch, Show deferred) keeps its own Tab stops.
 */
const IN_GROUPS = ".group .row:is([data-task-id], [data-reminder-id], [data-decision-id]), .group button, .group input";

/** What can be the groups' one Tab stop: what the arrows stop on, and a group's name or Clear all, which Left reaches. */
const STOPS = ".row:is([data-task-id], [data-reminder-id], [data-decision-id]), .group-heading, .group-more, .review-clear-all";

/** A row the arrows stop on and Return opens: a task's, a waiting reminder's (Batch 34), or a decision's (Batch 36). */
const ANY_ROW = ".row:is([data-task-id], [data-reminder-id], [data-decision-id])";

/** The row of what is open in the pane, a task or a waiting reminder, if the list shows it. */
function openRowIn(shell: Shell): HTMLElement | null {
  const view = shell.parts.view;
  const { selected, reminder, decision } = shell.state;
  if (selected !== null) return view.querySelector<HTMLElement>(`.row[data-task-id="${selected}"]`);
  if (reminder !== null) return view.querySelector<HTMLElement>(`.row[data-reminder-id="${reminder}"]`);
  if (decision !== null) return view.querySelector<HTMLElement>(`.row[data-decision-id="${decision}"]`);
  return null;
}

/** Open what a row is: its task, its waiting reminder, or its decision. */
function openRow(shell: Shell, row: HTMLElement): void {
  if (row.dataset.reminderId !== undefined) void shell.openReminder(Number(row.dataset.reminderId));
  else if (row.dataset.decisionId !== undefined) void shell.openDecision(Number(row.dataset.decisionId));
  else void shell.select(Number(row.dataset.taskId));
}

/** Something is open in the pane: a task, a waiting reminder or a decision. */
const paneOpen = (shell: Shell) => shell.state.detail !== null || shell.state.reminder !== null || shell.state.decision !== null;

/** A group's name, where Left goes from inside the group: its open or close button, else Review's Clear all. */
const nameOf = (el: Element) => el.closest(".group")?.querySelector<HTMLElement>(".group-heading, .review-clear-all") ?? null;

/** The buttons a stop keeps in the Tab order right after it: a row's own (never its tick box), and a group name's "Show fewer". */
function ownButtons(stop: HTMLElement): HTMLElement[] {
  if (stop.matches(".row")) return [...stop.querySelectorAll<HTMLElement>("button")];
  if (stop.matches(".group-heading, .review-clear-all")) return [...(stop.closest(".group")?.querySelectorAll<HTMLElement>(".group-fewer") ?? [])];
  return [];
}

/**
 * Make `to` the groups' one Tab stop, with its own buttons right after it.
 * Everything else in the groups is out of the Tab order: the arrows, Left
 * and Space reach it. Only for where the keys or the pointer go: it is kept
 * as where they were last.
 */
export function toStop(root: HTMLElement, to: HTMLElement): void {
  makeStop(root, to);
  lists.stop = to.dataset.focusKey ?? null;
}

/** `to` the one Tab stop, without keeping it as where the keys were last (settleStop's choice after a redraw). */
function makeStop(root: HTMLElement, to: HTMLElement): void {
  for (const el of root.querySelectorAll<HTMLElement>(IN_GROUPS)) if (el.tabIndex !== -1) el.tabIndex = -1;
  to.tabIndex = 0;
  for (const own of ownButtons(to)) own.tabIndex = 0;
}

/** The groups' one Tab stop now, if they have one. */
export function listStop(root: HTMLElement): HTMLElement | null {
  return [...root.querySelectorAll<HTMLElement>(".group [tabindex='0']")].find((el) => el.matches(STOPS)) ?? null;
}

/**
 * After a redraw, the one Tab stop: the open task's row, else what the keys
 * were last on in the groups, if it is still there to see, else the first
 * thing the arrows stop on. None of these is kept as where the keys were
 * last: they haven't gone there (R-1).
 */
function settleStop(root: HTMLElement): void {
  const kept = lists.stop === null ? null : root.querySelector<HTMLElement>(`.group:not(.empty) [data-focus-key="${CSS.escape(lists.stop)}"]`);
  const stop = root.querySelector<HTMLElement>(".row[aria-selected='true']") ?? (kept?.matches(STOPS) ? kept : null) ?? arrowStops(root)[0] ?? null;
  if (stop) makeStop(root, stop);
  else for (const el of root.querySelectorAll<HTMLElement>(IN_GROUPS)) el.tabIndex = -1;
}

// The tabs ---------------------------------------------------------------------

export function renderTabs(shell: Shell): void {
  const view = shell.state.view;
  if (!view) return;
  const root = shell.parts.tabs;
  const was = focusIn(root);
  // A search keeps in front the tab it started from (F-35); a click on it leaves the search.
  const on = tabOf(view.request) ?? lists.lastTab;
  lists.lastTab = on;
  // Decisions between Review and Done (Batch 36), with its count of open decisions.
  const tabs: [TabKey, string, number][] = [
    ["tasks", "Tasks", 0],
    ["review", "Review", view.reviewCount],
    ["decisions", DECISIONS_TAB, view.decisionCount],
    ["done", "Done", 0],
  ];
  root.replaceChildren(
    ...tabs.map(([key, label, count]) => {
      const tab = make("button", "tab");
      tab.dataset.tab = key;
      tab.dataset.focusKey = `tab:${key}`;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(key === on));
      tab.setAttribute("aria-controls", "view");
      // One Tab stop for the three: the tab in front. The arrows move between them (G-14).
      tab.tabIndex = key === on ? 0 : -1;
      tab.append(make("span", "tab-name", label));
      if (count > 0) tab.append(make("span", "tab-count", String(count)));
      // Read with words: "Review, 3 to look at" (G-6; review, R-2).
      if (key === "review" && count > 0) tab.setAttribute("aria-label", reviewTabName(count));
      if (key === "decisions" && count > 0) tab.setAttribute("aria-label", decisionsTabName(count));
      return tab;
    }),
  );
  // The keys on a tab go to the tab now in front, the one Tab stop, so
  // Command-1 to 3 from a tab leave them on what shows (review, R-6).
  if (was?.key.startsWith("tab:")) was.key = `tab:${on}`;
  giveFocusBack(root, was);
}

// The list ---------------------------------------------------------------------

/** The Tasks tab's bar: the switch with a count each, and Show deferred. */
function tasksBar(view: View, request: Extract<ViewRequest, { tab: "tasks" }>): HTMLElement {
  const bar = make("div", "view-bar");
  const group = make("div", "whose-switch");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Whose tasks");
  for (const whose of WHOSE) {
    const option = make("button", "whose-option");
    option.dataset.whose = whose;
    option.dataset.focusKey = `whose:${whose}`;
    option.setAttribute("aria-pressed", String(request.whose === whose));
    option.append(make("span", "whose-name", WHOSE_NAMES[whose]), make("span", "whose-count", String(view.whoseCounts[whose])));
    option.setAttribute("aria-label", `${WHOSE_NAMES[whose]}, ${taskCount(view.whoseCounts[whose])}`);
    group.append(option);
  }
  const deferred = make("label", "show-deferred");
  const box = make("input");
  box.type = "checkbox";
  box.checked = request.showDeferred;
  box.dataset.focusKey = "show-deferred";
  deferred.append(box, document.createTextNode("Show deferred"));
  bar.append(group, deferred);
  return bar;
}

/** The words and marks on a row's right: status, who, and its day. */
function rowMeta(row: Row, key: GroupKey, today: string): HTMLElement {
  const meta = make("span", "row-meta");
  /** An agent in its colour; you in plain words. */
  const who = (name: string, agent: string | null) => {
    const el = make("span", agent === null ? "row-who you" : "row-who", name);
    if (agent !== null) el.dataset.colour = agentColour(agent);
    return el;
  };
  const whoDid = (by: By) => (by.kind === "own session" ? ownSessionChip(by) : who(byName(by), by.kind === "you" ? null : by.kind === "started session" && by.agent ? by.agent : byName(by)));
  /** Who finished it, as words: "by you", "by an agent", or "by" and the agent's name in its colour (F-40). */
  const finishedByLine = (by: By) => {
    const line = make("span", "row-by", "by ");
    if (by.kind === "started session" && by.agent) line.append(who(agentName(by.agent), by.agent));
    else line.append(finishedBy(by));
    return line;
  };
  /**
   * Its due day, last, marked when past: the same on every row that shows
   * one. Not where the group's own name says it: no "Today" under Today, no
   * "Tomorrow" under Tomorrow (F-19).
   */
  const dueDay = () => {
    if (!row.due) return;
    if ((key === "today" && row.due === today) || (key === "tomorrow" && row.due === addDays(today, 1))) return;
    // Beside when a deferred task comes back, named as its due day (Batch 25, F-24).
    const due = timeEl("row-due", row.due, row.deferred && row.deferUntil ? dueWords(row.due, today) : dayWords(row.due, today));
    if (row.due < today) due.classList.add("late");
    meta.append(due);
  };
  if (row.status === "in_progress") meta.append(make("span", "row-tag", statusName(row.status)));
  if (row.status === "dropped") meta.append(make("span", "row-tag dropped", statusName(row.status)));
  if (row.handedBack && row.status === "open" && key !== "waiting") {
    // An agent handed it back and the person hasn't touched it since (Batch 12, item
    // 7): a dot and "Handed back", first, as a working agent's name has its
    // dot. Who handed it back is on its tooltip. One mark named by its
    // tooltip, as the repeat mark is: VoiceOver reads it once, whole, and not
    // its words again on their own.
    const mark = make("span", "row-handed-back");
    mark.setAttribute("role", "img");
    mark.title = handedBackWords(row.handedBack);
    const words = make("span", "row-handed-back-words", HANDED_BACK);
    words.setAttribute("aria-hidden", "true");
    mark.append(make("span", "row-handed-back-dot"), words);
    meta.append(mark);
  }

  if (key === "waiting") {
    // Who made it, and its due day where the Tasks tab shows it (fresh
    // reader, R-8: a made day there read as due). When it was made is in
    // its details.
    meta.append(whoDid(row.origin));
    dueDay();
    // No day to show: its place kept empty, so the name sits where the others' do (Batch 25, F-14).
    if (!meta.querySelector(".row-due")) {
      const none = make("span", "row-day-none");
      none.setAttribute("aria-hidden", "true");
      meta.append(none);
    }
    return meta;
  }
  if (row.status === "done" || row.status === "dropped") {
    // Who did it, and when. Review's are all agents', named on their colours; elsewhere in words.
    if (row.finishedBy) meta.append(key === "finished" ? whoDid(row.finishedBy) : finishedByLine(row.finishedBy));
    if (row.finishedAt) {
      // Under its day in Done, the time in that day: the heading says the day (as F-19 has it for Tasks).
      const words = doneDay(key) !== null ? timeWords(row.finishedAt) : dayWords(dayOfMoment(row.finishedAt), today);
      meta.append(timeEl("row-day", row.finishedAt, words, fullTime(row.finishedAt)));
    }
    return meta;
  }
  if (row.who !== null) meta.append(who(agentName(row.who), row.who));
  if (row.deferred && row.deferUntil) meta.append(timeEl("row-back", row.deferUntil, backWords(row.deferUntil, today)));
  if (row.repeat) {
    // A quiet mark that it repeats, in the row's own soft ink; its words on hover.
    const mark = make("span", "row-repeat", "\u21bb");
    // A mark, named by its tooltip: VoiceOver reads it once (G-6).
    mark.setAttribute("role", "img");
    mark.title = `Repeats ${repeatWords(row.repeat)}`;
    meta.append(mark);
  }
  dueDay();
  return meta;
}

/** What a row shows, for its name (G-6): the facts rowMeta and the agents' parts draw on it. */
function rowFacts(row: Row, key: GroupKey, today: string): RowFacts {
  const finished = row.status === "done" || row.status === "dropped";
  const working = !finished && row.running !== null;
  const plain = !finished && key !== "waiting";
  const dueShown = row.due !== null && !((key === "today" && row.due === today) || (key === "tomorrow" && row.due === addDays(today, 1)));
  return {
    title: row.title,
    status: row.status,
    agent: plain ? (row.who ?? (working ? row.running!.agent : null)) : null,
    handedBack: plain && row.status === "open" ? (row.handedBack ?? null) : null,
    working,
    madeBy: key === "waiting" ? row.origin : null,
    finishedBy: finished ? row.finishedBy : null,
    finishedAt: finished ? row.finishedAt : null,
    back: plain && row.deferred && row.deferUntil ? row.deferUntil : null,
    repeats: plain && row.repeat ? repeatWords(row.repeat) : null,
    due: !finished && dueShown ? row.due : null,
  };
}

function drawRow(row: Row, key: GroupKey, view: View, selected: number | null): HTMLLIElement {
  const li = make("li", "row");
  li.dataset.taskId = String(row.id);
  li.dataset.focusKey = `row:${row.id}`;
  li.dataset.status = row.status;
  li.draggable = true;
  li.tabIndex = -1;
  // Named by its task, never by its tick box (G-6). The open one is the
  // current row: a list item can't be selected, and aria-current is what
  // Chromium gives the Mac (AXARIACurrent). aria-selected stays for lists.css.
  li.setAttribute("aria-label", rowName(rowFacts(row, key, view.today), view.today));
  if (row.id === selected) {
    li.setAttribute("aria-selected", "true");
    li.setAttribute("aria-current", "true");
  }
  if (row.deferred) li.classList.add("deferred");
  const done = make("input", "row-done");
  done.type = "checkbox";
  // Ticked a moment ago, it shows its tick for its moment (F-14).
  const kept = lists.ticking.get(row.id);
  done.checked = kept ? kept.ticked : row.status === "done";
  if (kept?.ticked) li.classList.add("ticking");
  done.dataset.focusKey = `done:${row.id}`;
  if (row.status === "dropped") {
    // A dropped task has a mark of its own there, not an empty box to tick: a
    // click brings it back (F-25). So it is a button to VoiceOver, and Return
    // presses it as Space does (G-6). Its tooltip is for the pointer: VoiceOver
    // has it in the name already (aria-description left empty).
    done.title = BRING_BACK;
    done.setAttribute("role", "button");
    done.setAttribute("aria-description", "");
    done.setAttribute("aria-label", forTask(BRING_BACK, row.title));
    done.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) done.click();
    });
  } else done.setAttribute("aria-label", forTask(MARK_DONE, row.title));
  // The box in a column one title line high, so it sits level with the title when the quiet words go under it.
  const tick = make("span", "row-tick");
  tick.append(done);
  // The title and its quiet words: they go under the title when it would have less than 160 pixels (F-20).
  const main = make("div", "row-main");
  const meta = rowMeta(row, key, view.today);
  // An agent added it, and it hasn't been opened (A-1, Batch 29): first in its quiet words, and in its name.
  if (key !== "waiting" && isNew(row)) {
    const mark = make("span", "row-new", NEW_MARK);
    mark.setAttribute("role", "img");
    mark.setAttribute("aria-label", NEW_MARK);
    meta.prepend(mark);
    li.setAttribute("aria-label", `${li.getAttribute("aria-label")}, ${NEW_MARK.toLowerCase()}`);
  }
  main.append(make("span", "row-title", row.title), meta);
  li.append(tick, main);
  return li;
}

/**
 * The mark in a waiting reminder's tick column (Batch 34): a bell, in the
 * soft ink, in place of a box to tick: nothing in Brega marks it done. Its
 * words, "For Reminders", are beside the title; the bell says it again to the eye.
 */
function reminderMark(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 14 14", width: "14", height: "14", fill: "none", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: "row-reminder-mark" })) {
    svg.setAttribute(k, v);
  }
  const bell = document.createElementNS(ns, "path");
  bell.setAttribute("d", "M3.5 10V6.5a3.5 3.5 0 0 1 7 0V10l1 1h-9z");
  const clapper = document.createElementNS(ns, "path");
  clapper.setAttribute("d", "M5.75 12.25a1.4 1.4 0 0 0 2.5 0");
  svg.append(bell, clapper);
  return svg;
}

/**
 * A reminder waiting for the person's OK, as a row in Review (Batch 34): its
 * mark and "For Reminders", its title, its list by name, its day and time (in
 * the warning ink, with "Time passed", once they went by), and why the last
 * Approve couldn't send it. Dismiss is added by src/renderer/waiting/. A
 * click or Return opens it; it can't be ticked or dragged.
 */
function drawReminderRow(row: ReminderRow, view: View, open: number | null): HTMLLIElement {
  const li = make("li", "row row-reminder");
  li.dataset.reminderId = String(row.id);
  li.dataset.focusKey = `reminder:${row.id}`;
  li.tabIndex = -1;
  li.setAttribute("aria-label", reminderRowName(row, view.today));
  if (row.id === open) {
    li.setAttribute("aria-selected", "true");
    li.setAttribute("aria-current", "true");
  }
  const tick = make("span", "row-tick");
  tick.append(reminderMark());
  const meta = make("span", "row-meta");
  meta.append(make("span", "row-tag row-for-reminders", FOR_REMINDERS));
  // Which of the person's lists, by the name Settings keeps; which of the two it is on its tooltip.
  const list = make("span", row.listName === null ? "row-list changed" : "row-list", listWords(row));
  list.title = roleWords(row.role);
  meta.append(list);
  if (row.passed) meta.append(make("span", "row-passed", TIME_PASSED));
  const when = whenWords(row, view.today);
  if (when !== null && row.day !== null) {
    const day = timeEl("row-due", row.time === null ? row.day : `${row.day}T${row.time}`, when);
    if (row.passed) day.classList.add("late");
    meta.append(day);
  } else {
    const none = make("span", "row-day-none");
    none.setAttribute("aria-hidden", "true");
    meta.append(none);
  }
  const main = make("div", "row-main");
  main.append(make("span", "row-title", row.title), meta);
  li.append(tick, main);
  // A failed send stays waiting, with the reason in one line; one that never came back says so instead.
  if (row.staleSend || row.sendFailure !== null) {
    const failed = make("p", "row-failure", row.staleSend ? STALE_SEND_LINE : notSentWords(row.sendFailure!));
    failed.setAttribute("aria-hidden", "true");
    li.append(failed);
  }
  return li;
}

/** Review's waiting tasks and reminders together, newest first, as each came (Batch 34). */
function waitingInOrder(rows: Row[], reminders: ReminderRow[]): ({ task: Row } | { reminder: ReminderRow })[] {
  const out: ({ task: Row } | { reminder: ReminderRow })[] = [];
  let r = 0;
  for (const task of rows) {
    while (r < reminders.length && reminders[r]!.createdAt > task.createdAt) out.push({ reminder: reminders[r++]! });
    out.push({ task });
  }
  while (r < reminders.length) out.push({ reminder: reminders[r++]! });
  return out;
}

function drawGroup(group: Group, view: View, selected: number | null, reminder: number | null = null): HTMLElement {
  const section = make("section", "group");
  section.dataset.group = group.key;
  // How many it has in all, counted by the store: more than its rows when the window holds only part of it (Batch 27, Part A).
  const total = group.total;
  const reminders = group.reminders ?? [];
  const held = group.rows.length + reminders.length;
  if (total === 0) section.classList.add("empty");
  // Only the Tasks tab's groups and Done's days close and stop at seven. Review and a search show every task they have.
  const closing = closes(group.key);
  const open = !closing || isOpen(group.key, view.today);
  if (!open) section.classList.add("closed");
  const title = groupHeading(group.key, view.today);

  const heading = make("h2", "group-name");
  const count = make("span", "group-count", String(total));
  if (closing) {
    const button = make("button", "group-heading");
    button.dataset.focusKey = `group:${group.key}`;
    button.setAttribute("aria-expanded", String(open));
    button.setAttribute("aria-label", groupName(title, total));
    button.append(chevron(), make("span", "group-title", title), count);
    heading.append(button);
  } else {
    heading.setAttribute("aria-label", reminders.length > 0 ? waitingGroupName(title, total - reminders.length, reminders.length) : groupName(title, total));
    heading.append(make("span", "group-title", title), count);
  }
  section.append(heading);

  const list = make("ol", "rows");
  const limit = closing && !lists.expanded.has(group.key) ? SHOWN_IN_GROUP : held;
  if (open && reminders.length > 0) {
    // Only Review's waiting group has reminders, and it never closes: all of it.
    for (const item of waitingInOrder(group.rows, reminders)) list.append("task" in item ? drawRow(item.task, group.key, view, selected) : drawReminderRow(item.reminder, view, reminder));
  } else if (open) for (const row of group.rows.slice(0, limit)) list.append(drawRow(row, group.key, view, selected));
  section.append(list);
  // Every task the window holds of it is drawn, and it has more: how many, in plain words.
  if (open && limit >= held && total > held) section.append(make("p", "group-not-held", notHeldWords(total - held)));
  if (open && total > limit && limit < held) {
    const more = make("button", "group-more link-button", moreWords(total - limit));
    more.dataset.focusKey = `more:${group.key}`;
    more.setAttribute("aria-label", `${moreWords(total - limit)} in ${title}`);
    section.append(more);
  } else if (open && closing && total > SHOWN_IN_GROUP) {
    // Opened with "N more": a way back to seven (F-32).
    const fewer = make("button", "group-fewer link-button", FEWER);
    fewer.dataset.focusKey = `fewer:${group.key}`;
    fewer.setAttribute("aria-label", `${FEWER} in ${title}`);
    section.append(fewer);
  }
  return section;
}

/** What an empty list says. With no tasks at all, Tasks says how to add one (F-22). */
function emptyWords(view: View): string {
  const request = view.request;
  if ("search" in request) return EMPTY_FOUND;
  if (request.tab === "tasks") return view.firstRun ? firstRunWords(keyWords(QUICK_ADD_KEYS)) : EMPTY_TASKS[request.whose];
  return request.tab === "review" ? EMPTY_REVIEW : EMPTY_DONE;
}

/**
 * Review with nothing in it (Batch 25, F-15): a finished state, set on the
 * rows' grid, a quiet done mark in the tick boxes' column and its words where
 * a heading's start; under them, what will ever arrive here.
 */
function reviewEmpty(): HTMLElement {
  const block = make("div", "review-empty");
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 16 16", width: "16", height: "16", fill: "none", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: "review-empty-mark" })) {
    svg.setAttribute(k, v);
  }
  const circle = document.createElementNS(ns, "circle");
  for (const [k, v] of Object.entries({ cx: "8", cy: "8", r: "6.25" })) circle.setAttribute(k, v);
  const tick = document.createElementNS(ns, "path");
  tick.setAttribute("d", "m5.25 8.25 1.875 1.875 3.625-3.875");
  svg.append(circle, tick);
  block.append(svg, make("p", "view-empty", EMPTY_REVIEW), make("p", "view-empty-what", REVIEW_HOLDS));
  return block;
}

/** The empty list's line. The first run's keys keep to one line ("Control-Option-Space" isn't broken at a hyphen). */
function emptyLine(view: View): HTMLElement {
  if ("tab" in view.request && view.request.tab === "review") return reviewEmpty();
  const words = emptyWords(view);
  const line = make("p", "view-empty", words);
  const keys = keyWords(QUICK_ADD_KEYS);
  const at = words.indexOf(keys);
  if (view.firstRun && at >= 0) line.replaceChildren(words.slice(0, at), make("span", "view-keys", keys), words.slice(at + keys.length));
  return line;
}

// A task the person just added, out of sight (F-3) -------------------------------------------

/**
 * After the person adds a task (src/renderer/edit/tools.ts): if it went into a group
 * that is closed, or past the seven an open group shows, that group's
 * heading is lit for a moment, so the person sees where it went. The group stays as
 * it was (spec, T13). The notice says where too.
 */
export function showWhereAdded(shell: Shell, id: number): void {
  lists.added = { id, at: performance.now(), seen: false };
  if (shell.state.view) lightAdded(shell.parts.view, shell.state.view);
}

/** Light the heading of the group the added task went into unseen; a redraw in the meantime picks the light up where it was. */
function lightAdded(root: HTMLElement, view: View): void {
  const added = lists.added;
  if (!added) return;
  const elapsed = performance.now() - added.at;
  if (elapsed >= LIT_MS) {
    lists.added = null;
    return;
  }
  const group = view.groups.find((g) => g.rows.some((r) => r.id === added.id));
  // Not in this list (another side, a search), or in sight: nothing to light.
  if (!group || !isTimeGroup(group.key) || root.querySelector(`.row[data-task-id="${added.id}"]`)) return;
  const section = root.querySelector<HTMLElement>(`section.group[data-group="${group.key}"]`);
  const heading = section?.querySelector<HTMLElement>(".group-heading");
  if (!section || !heading || section.classList.contains("lit")) return;
  section.classList.add("lit");
  heading.style.animationDelay = `-${Math.round(elapsed)}ms`;
  // Scrolled out of sight, or under the notice: brought into view, once, so the person sees it light (review of Batch 10, F-3).
  // Only a notice over the list hides it: in a small window it may sit over the details (Batch 13, review R-5).
  if (added.seen) return;
  added.seen = true;
  const box = heading.getBoundingClientRect();
  const area = root.getBoundingClientRect();
  const notice = document.getElementById("notice");
  const said = notice?.hasChildNodes() ? notice.getBoundingClientRect() : null;
  const overList = said !== null && said.left < area.right && said.right > area.left;
  const bottom = overList ? Math.min(area.bottom, said.top) : area.bottom;
  if (box.top < area.top || box.bottom > bottom) heading.scrollIntoView({ block: "center" });
}

// A task ticked a moment ago (F-14) ----------------------------------------------------

/**
 * A task the person ticked shows its tick for a moment (src/renderer/edit/rows.ts).
 * Its finish is sent at once (review R-1), but its row stays where it is,
 * ticked, until the moment is over, so nothing moves under the pointer: a
 * redraw meanwhile draws it there even once the finish has taken it out of
 * the list. `ticked` false: a second tick is taking the finish back, and the
 * row stays, unticked, until that is done.
 */
export function keepTicking(shell: Shell, row: Row, ticked: boolean): void {
  const view = shell.state.view;
  let kept = lists.ticking.get(row.id);
  if (!kept && view) {
    const group = view.groups.find((g) => g.rows.some((r) => r.id === row.id));
    if (group) kept = { row, group: group.key, at: group.rows.findIndex((r) => r.id === row.id), drawnFor: JSON.stringify(view.request), ticked };
  }
  if (!kept) return;
  kept.ticked = ticked;
  lists.ticking.set(row.id, kept);
  const li = shell.parts.view.querySelector<HTMLElement>(`.row[data-task-id="${row.id}"]`);
  li?.classList.toggle("ticking", ticked);
  const box = li?.querySelector<HTMLInputElement>(".row-done");
  if (box) box.checked = ticked;
}

/** Whether the task's row is being kept for its moment (keepTicking). */
export const isKept = (id: number): boolean => lists.ticking.has(id);

/** The moment is over: the row is drawn as the task now stands (gone, if it was marked done). */
export function stopTicking(shell: Shell, id: number): void {
  if (!lists.ticking.delete(id)) return;
  void shell.reload();
}

/** A group with the rows ticked a moment ago that their finish already took out of it, back where they were. */
function withKept(group: Group, drawnFor: string): Group {
  const back = [...lists.ticking.values()].filter((k) => k.group === group.key && k.drawnFor === drawnFor && !group.rows.some((r) => r.id === k.row.id));
  if (back.length === 0) return group;
  const rows = [...group.rows];
  for (const k of back.sort((a, b) => a.at - b.at)) rows.splice(Math.min(k.at, rows.length), 0, k.row);
  return { ...group, rows, total: group.total + back.length };
}

/**
 * In a search, a result ticked by the keys moves down among the done ones
 * (Batch 17, item 1). The keys stay where it was, on the result now in its
 * place, as they do when a ticked row leaves the Tasks tab, so Space, Down
 * goes over each open result in turn (review B17-R2). A click leaves them be.
 */
function movedTick(root: HTMLElement, request: ViewRequest, was: ReturnType<typeof focusIn>): ReturnType<typeof focusIn> {
  if (!was?.row || was.key !== was.row || !("search" in request) || lastInput() !== "keys") return was;
  if (!lists.ticking.get(Number(was.row.slice("row:".length)))?.ticked) return was;
  const now = root.querySelectorAll<HTMLElement>(".row")[was.index]?.dataset.focusKey;
  return now && now !== was.key ? { ...was, key: now, row: now } : was;
}

// The keys, when the open task left the list (F-4) -------------------------------------

/**
 * Where the open task's row was, while the keys wait in the list on no row
 * because that task left it (deferred, given to an agent, started, done):
 * so the list's ring is never on another task than the one open. Null when
 * the keys are anywhere else. Down goes to the row now in its place, Up to
 * the one above (src/renderer/keys/).
 */
export function listGap(shell: Shell): number | null {
  return document.activeElement === shell.parts.view ? lists.gap : null;
}

// Where the keys go back to (Batch 11, G-4) ----------------------------------------------

/** Where the keys were: what had them, and its focus key, to find it again in a list drawn anew. */
export interface KeysWere {
  el: HTMLElement;
  key: string | null;
}

/** The keys on a row, or another stop in the groups, now their one Tab stop. */
function keysOnRow(view: HTMLElement, row: HTMLElement): void {
  toStop(view, row);
  landOn(row);
}

/**
 * The keys wait in the list itself, on no row: Down then goes to its first
 * row, Up to its last (or on from the open task's row, if it shows).
 */
export function keysToList(shell: Shell): void {
  lists.gap = null;
  landOn(shell.parts.view);
}

/**
 * The keys on the task's row, as the arrows leave them, with the task still
 * open (Escape in a box of its details, G-4). Not in the list (deferred out of
 * it, say): they wait in the list, and go to no other row (Batch 10, F-4).
 */
export function keysToRow(shell: Shell, id: number): void {
  const row = shell.parts.view.querySelector<HTMLElement>(`.row[data-task-id="${id}"]`);
  if (row) keysOnRow(shell.parts.view, row);
  else keysToList(shell);
}

/**
 * Put the keys where they were, else on the list's row: the open task's, or
 * with none open the groups' Tab stop (where the person was last, else the first).
 * Else the list itself: with a task open that isn't in the list, the ring
 * goes on no other task (Batch 10, F-4).
 */
function land(shell: Shell, were: KeysWere | null): void {
  const view = shell.parts.view;
  let to: HTMLElement | null = were?.el.isConnected ? were.el : null;
  // Drawn anew since: the same row or button, by its focus key.
  if (!to && were?.key) to = document.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(were.key)}"]`);
  if (!to) to = paneOpen(shell) ? openRowIn(shell) : listStop(view);
  if (!to) return keysToList(shell);
  if (to.matches(STOPS) && to.closest(".group") && view.contains(to)) keysOnRow(view, to);
  else landOn(to);
}

/**
 * Put the keys back where they were (`were`), or, if that is gone, on the
 * row Tab reaches in the list, else the list itself (Batch 11, G-4): after
 * Escape in Add a task or Search, and after a key that shows another list
 * while nothing had the keys (Command-1 to 3, Option-Command-1 to 3). When
 * the list the person asked for isn't drawn yet, once it is. Only if nothing has
 * taken the keys meanwhile.
 */
export function keysBack(shell: Shell, were: KeysWere | null): void {
  const wanted = requestKey(shell.state.request);
  const drawn = shell.state.view;
  if (drawn !== null && requestKey(drawn.request) === wanted && !lists.dragging) {
    lists.landing = null;
    land(shell, were);
  } else lists.landing = { for: wanted, were };
}

/**
 * After a key that shows another list while the keys were somewhere: if the
 * new list closes the task they were in, so they are on nothing once the
 * window is drawn, they land as keysBack would put them (B40-4). Otherwise
 * they stay where they were.
 */
export function keysBackIfLost(shell: Shell): void {
  const wanted = requestKey(shell.state.request);
  const drawn = shell.state.view;
  if (drawn !== null && requestKey(drawn.request) === wanted) return;
  lists.landing = { for: wanted, were: null, late: true };
}

// What Down and Up stop on (Batch 11, G-8) ------------------------------------------------

/**
 * What Down and Up stop on, in the order on screen: every row, a closed
 * group's heading, and an open group's "N more" line, so Return opens them
 * and every task can be reached by the arrows. An open group's heading and
 * its "Show fewer" are not stops: the arrows go past them. The menu's Next
 * Task and Previous Task go from row to row only (src/renderer/keys/).
 */
export function arrowStops(view: HTMLElement): HTMLElement[] {
  return [...view.querySelectorAll<HTMLElement>(`${ANY_ROW}, .group.closed:not(.empty) .group-heading, .group-more`)];
}

/**
 * Where Down (or Up) goes from `from`: the next stop on screen, or the one
 * before; at either end it stays. From the list itself, the first stop (or
 * the last). From what isn't a stop (an open group's heading, its "Show
 * fewer"), the first stop after it (or the last one before it).
 */
export function nextStop(view: HTMLElement, from: HTMLElement | null, down: boolean): HTMLElement | null {
  const stops = arrowStops(view);
  if (stops.length === 0) return null;
  if (from === null) return (down ? stops[0] : stops.at(-1)) ?? null;
  const at = stops.indexOf(from);
  if (at >= 0) return stops[Math.max(0, Math.min(stops.length - 1, at + (down ? 1 : -1)))] ?? null;
  const after = (el: HTMLElement) => (from.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  return (down ? stops.find(after) : stops.findLast((el) => !after(el) && el !== from)) ?? null;
}

/**
 * Put the keys on a stop the arrows reached: it is now the groups' one Tab
 * stop. With a task open, the open task follows them onto a row. On a
 * heading or an "N more" line, the open task stays as it is.
 */
export function arrowTo(shell: Shell, to: HTMLElement | null): void {
  if (!to) return;
  const view = shell.parts.view;
  toStop(view, to);
  to.focus();
  if (!to.matches(ANY_ROW)) return;
  // With the detail open (a task or a waiting reminder), it follows the keys.
  if (paneOpen(shell)) openRow(shell, to);
}

/** A list asked for, as one string, whatever the order of its parts. */
const requestKey = (request: ViewRequest) => ("search" in request ? `search:${request.search}` : request.tab === "tasks" ? `tasks:${request.whose}:${request.showDeferred}` : request.tab);

export function renderView(shell: Shell): void {
  const view = shell.state.view;
  if (!view) return;
  const root = shell.parts.view;
  if (lists.dragging) {
    lists.drawAfterDrag = true;
    return;
  }
  // A view not drawn before: what was in sight until now, to hold it against (A-1).
  const before = lists.look?.view === view ? null : drawnRows(root);
  // An open task is looked at: its New mark goes (A-1), and for good (Batch 29: the tasks file keeps it).
  const selected = shell.state.selected;
  if (selected !== null && !lists.opened.has(selected)) {
    lists.opened.add(selected);
    window.tasks.opened(selected);
  }
  const was = focusIn(root);
  // The keys wait in the list on no row, where the open task was (F-4).
  const waiting = listGap(shell) !== null;
  const under = pointer.over ? keyAt(pointer.x, pointer.y) : null;
  const request = view.request;
  const parts: HTMLElement[] = [];
  if ("tab" in request && request.tab === "tasks") {
    lists.showDeferred = request.showDeferred;
    parts.push(tasksBar(view, request));
  }
  if ("tab" in request && request.tab === "decisions") {
    // No task groups: its own, by name, then "Closed this week" (decision-rows.ts).
    parts.push(...drawDecisionList(view, shell.state.decision, new Date()));
  } else {
    const shown = view.groups.map((group) => withKept(group, JSON.stringify(request)));
    const groups = shown.map((group) => drawGroup(group, view, shell.state.selected, shell.state.reminder));
    parts.push(...groups);
    if (shown.every((group) => group.rows.length === 0 && (group.reminders?.length ?? 0) === 0)) parts.push(emptyLine(view));
  }
  if (view.more) parts.push(make("p", "view-more", MORE_THAN_SHOWN));
  root.replaceChildren(...parts);
  root.dataset.tab = tabOf(request) ?? "search";
  // The list can hold the keys itself (F-4): named for what it shows.
  root.setAttribute("aria-label", "search" in request ? GROUP_HEADINGS.found : request.tab === "tasks" ? "Tasks" : request.tab === "review" ? "Review" : request.tab === "decisions" ? DECISIONS_TAB : "Done");
  // No tasks at all: the pane beside the list says nothing (F-22, lists.css).
  root.toggleAttribute("data-first-run", view.firstRun);
  lightAdded(root, view);
  // What agents did and are doing, on the rows just drawn (src/renderer/agents/).
  drawAgentParts(shell, root);
  // Approve and Dismiss on Review's "Waiting for your OK" rows (src/renderer/waiting/).
  drawWaitingParts(shell, root);
  if (tabOf(request) === "review") reviewShape(root);

  // The groups are one Tab stop: the open row if it is in sight, else where the keys were last, else the first (Batch 13, item 1).
  // A list asked for afresh (another tab, Mine, Agents or All, a search) starts
  // at the top, unless the keys are on a row in it (giveFocusBack, below: R-1).
  const drawnFor = JSON.stringify(request);
  const fresh = drawnFor !== lists.drawnFor;
  if (fresh) lists.stop = null;
  settleStop(root);

  if (fresh) {
    lists.drawnFor = drawnFor;
    root.scrollTop = 0;
  }
  const open = shell.state.selected;
  const rowOpen = openRowIn(shell);
  if (open !== null && was?.row === `row:${open}` && !rowOpen && shell.state.detail?.task.id === open) {
    // The open task left the list while its row had the keys: they wait in
    // the list, on no row, so the ring goes to no other task (F-4).
    lists.gap = was.index;
    root.focus({ preventScroll: true });
  } else if (waiting) {
    // Still waiting. If the open task is back in the list (undone), the keys go back to its row.
    if (rowOpen) {
      toStop(root, rowOpen);
      rowOpen.focus({ preventScroll: true });
    }
  } else {
    // Settle only when Review is drawn again, not when the keys come to it from another list (B40R-4).
    giveFocusBack(root, movedTick(root, request, was), tabOf(request) === "review" && !fresh);
    // What had the keys is gone, with no row in its place (Clear all, with its
    // group; the last row of a list): the first row, else the list (G-4).
    if (was !== null && keysNowhere()) {
      const first = root.querySelector<HTMLElement>(ANY_ROW);
      if (first) keysOnRow(root, first);
      else keysToList(shell);
    }
  }
  // The list the person asked for, drawn: the keys go where keysBack was asked to put
  // them, unless something has them now. The person asked for another since: dropped.
  if (lists.landing !== null && requestKey(shell.state.request) !== lists.landing.for) lists.landing = null;
  if (lists.landing !== null && requestKey(request) === lists.landing.for) {
    const { were, late } = lists.landing;
    lists.landing = null;
    if (keysNowhere()) land(shell, were);
    // The rest of the window is drawn after the list, in this same turn: the open task may close then.
    else if (late) queueMicrotask(() => void (keysNowhere() && land(shell, were)));
  }
  // In Review, a row or button that just slid under the pointer can't be clicked for a moment (W-1).
  if (pointer.over && (tabOf(request) === "review" || tabOf(request) === "decisions") && keyAt(pointer.x, pointer.y) !== under) {
    settling = { until: performance.now() + SETTLE_MS, x: pointer.x, y: pointer.y };
  }
  if (before !== null) {
    const last = lists.look;
    lists.look = { view, at: Date.now() };
    // Only the Tasks tab as it was, on the same day, with changes from outside and none of the window's own.
    if (last !== null && shell.state.outside && tabOf(request) === "tasks" && requestKey(last.view.request) === requestKey(request) && last.view.today === view.today) {
      const changes = outsideChanges(last.view, view, before, drawnRows(root), last.at);
      if (changes.size > 0) tellOutside(shell, changes, last.view.reviewCount, view.reviewCount);
    }
  }
}

// Changes made outside the window (Batch 26, A-1) ---------------------------------

/** The mark on a row an agent added, until it is opened. */
export const NEW_MARK = "New";

/** Changes this close together are one burst, told in one notice. */
export const BURST_MS = 2_000;

/**
 * A task not in the list drawn before counts as added if it was made after
 * that list was drawn, less this: the list may have been read from the
 * tasks file a moment before it was drawn. One made earlier came from
 * elsewhere (the other side of the switch, say): it moved.
 */
const ADDED_SLACK_MS = 10_000;

const agentMade = (by: By) => by.kind === "own session" || by.kind === "started session";

/** Whether a row has the New mark: an agent made it, it is still to do, and the person hasn't opened it (the tasks file, or this window a moment ago). */
function isNew(row: Row): boolean {
  return agentMade(row.origin) && (row.status === "open" || row.status === "in_progress") && !row.opened && !lists.opened.has(row.id);
}

/** The rows drawn in the groups now, with their groups: what the person can see. A row ticked a moment ago is their own change, and left out. */
function drawnRows(root: HTMLElement): Map<number, GroupKey> {
  const rows = new Map<number, GroupKey>();
  for (const li of root.querySelectorAll<HTMLElement>("section.group .row[data-task-id]")) {
    const id = Number(li.dataset.taskId);
    const key = li.closest<HTMLElement>("section.group")?.dataset.group as GroupKey | undefined;
    if (key && !lists.ticking.has(id)) rows.set(id, key);
  }
  return rows;
}

/**
 * What changed among the rows in sight, before (`before`, drawn for `was`)
 * and now (`after`, drawn for `now`): a row gone from the list, a row in
 * another group, a row added. A row still in its group that went out of
 * sight or came into it (past the seven shown, say) is no news.
 */
function outsideChanges(was: View, now: View, before: Map<number, GroupKey>, after: Map<number, GroupKey>, wasAt: number): Map<number, Outside> {
  const where = (view: View) => new Map(view.groups.flatMap((group) => group.rows.map((row) => [row.id, { row, key: group.key }] as const)));
  const then = where(was);
  const there = where(now);
  const groupWords = (key: GroupKey) => GROUP_NAMES[key as TimeGroup] ?? key;
  const changes = new Map<number, Outside>();
  for (const [id, key] of before) {
    const n = there.get(id);
    const title = then.get(id)?.row.title;
    if (!n && title !== undefined) changes.set(id, { kind: "left", title });
    else if (n && n.key !== key) changes.set(id, { kind: "moved", title: n.row.title, to: groupWords(n.key) });
  }
  for (const [id, key] of after) {
    if (before.has(id)) continue;
    const row = there.get(id)?.row;
    if (!row) continue;
    const old = then.get(id);
    if (old === undefined) {
      changes.set(id, Date.parse(row.createdAt) >= wasAt - ADDED_SLACK_MS ? { kind: "added", title: row.title, by: byName(row.origin) } : { kind: "moved", title: row.title, to: groupWords(key) });
    } else if (old.key !== key) changes.set(id, { kind: "moved", title: row.title, to: groupWords(key) });
  }
  return changes;
}

/**
 * Tell the person what changed outside the window, in one notice for a
 * burst: changes within BURST_MS of the last, while its notice still shows,
 * are told together. Never in place of a notice with Undo, a failure, or a
 * wait for the tasks file (Batch 25: only a notice without Undo goes before
 * its time). No Undo of its own: the window can't take back an agent's change.
 */
function tellOutside(shell: Shell, changes: Map<number, Outside>, reviewBefore: number, reviewNow: number): void {
  const notice = shell.parts.notice;
  const burst = lists.burst;
  const going = burst !== null && notice.textContent === burst.said && performance.now() - burst.at < BURST_MS;
  if (!going) {
    lists.burst = null;
    const how = notice.hasChildNodes() ? notice.dataset.how : undefined;
    if (how !== undefined && (how !== "worked" || notice.querySelector(".notice-undo"))) return;
  }
  const all = new Map(going ? burst!.changes : []);
  for (const [id, change] of changes) {
    const had = all.get(id);
    // Added and then taken away in one burst: nothing to tell. Added and then moved: still added.
    if (had?.kind === "added" && change.kind === "left") all.delete(id);
    else if (had?.kind === "added" && change.kind === "moved") continue;
    else all.set(id, change);
  }
  if (all.size === 0) return;
  const reviewFrom = going ? burst!.reviewFrom : reviewBefore;
  const said = outsideWords([...all.values()], Math.max(0, reviewNow - reviewFrom));
  shell.say(said, "worked", null);
  lists.burst = { changes: all, reviewFrom, said, at: performance.now() };
}

// Review's rows, one shape (Batch 25, F-14) ----------------------------------------

/**
 * Review's rows in one shape: the title with who and the day at the right,
 * then what the agent said (a finished row), then the row's buttons, under
 * the title. So a waiting row's Dismiss goes into a row of buttons of its
 * own, as a finished row's Looks good and Reopen are (src/renderer/waiting/
 * puts it beside the day). The days sit in one column as wide as the widest
 * (--review-day, lists.css), so every name and day down the tab shares its
 * edges.
 */
function reviewShape(root: HTMLElement): void {
  for (const li of root.querySelectorAll<HTMLElement>(`section.group[data-group="waiting"] ${ANY_ROW}`)) {
    const buttons = [...li.querySelectorAll<HTMLElement>(".row-meta > button")];
    if (buttons.length === 0) continue;
    const actions = make("div", "row-actions");
    actions.append(...buttons);
    li.append(actions);
  }
  root.style.removeProperty("--review-day");
  const days = [...root.querySelectorAll<HTMLElement>(":is(.row-day, .row-due)")].filter((el) => el.closest('[data-group="waiting"], [data-group="finished"]'));
  const widest = Math.max(0, ...days.map((el) => el.getBoundingClientRect().width));
  if (widest > 0) root.style.setProperty("--review-day", `${Math.ceil(widest)}px`);
}

// Down Arrow from a tab (Batch 25, F-20) --------------------------------------------

/**
 * Down Arrow on a tab takes the keys into its list, in every tab (Batch 25,
 * F-20, a change to how the person works): onto the open task's row, else the
 * groups' one Tab stop (where the keys were last in them, else the first).
 * Past the Tasks tab's bar, which keeps its own Tab stops. An empty list: the
 * keys stay on the tab. The tab's list not drawn yet (the arrows just showed
 * it): they go once it is, as after Command-1 to 3 (keysBack).
 */
function downFromTab(shell: Shell, tab: HTMLElement): void {
  const drawn = shell.state.view;
  if (drawn !== null && tabOf(drawn.request) === tab.dataset.tab && requestKey(drawn.request) === requestKey(shell.state.request)) {
    const view = shell.parts.view;
    const to = openRowIn(shell) ?? listStop(view);
    if (to) keysOnRow(view, to);
    return;
  }
  tab.blur();
  keysBack(shell, null);
}

// The detail pane's facts (the trail is src/renderer/trail/'s) -------------------

export function renderFacts(shell: Shell): void {
  const detail = shell.state.detail;
  const root = shell.parts.facts;
  if (!detail) {
    root.replaceChildren();
    return;
  }
  const { task } = detail;
  const now = new Date();
  // One quiet line (Batch 10, F-13): "T-3 · Open · made today, 9:17 AM",
  // with when it was finished or approved, and who made it when it wasn't
  // you (the trail says how). Each fact keeps its name, unseen, for VoiceOver. Who has
  // it is Who, above; the line that an agent there won't start by itself is
  // by Who (F-12); a hand-off's day is under the row of actions (F-23). A
  // waiting task's box, with Approve, is under its notes (src/renderer/edit/fields.ts).
  const facts = make("dl", "facts");
  const fact = (label: string, key: string, ...value: (string | Node)[]) => {
    const dd = make("dd");
    dd.dataset.fact = key;
    dd.append(...value);
    facts.append(make("dt", undefined, label), dd);
  };
  /** When, as in a sentence ("today, 9:17 AM"), the whole date and time in its tooltip. */
  // Past moments as the trail and "finished it" write them, a date and never a bare weekday (Batch 25, F-8; the reviewer's R-7).
  const when = (moment: string) => timeEl("fact-time", moment, pastInSentence(moment, now), fullTime(moment));
  /** By whom, unless it was you: "by Writer", "by your session", "by an agent". */
  const by = (who: By | null) => (who === null || who.kind === "you" ? [] : [` by ${finishedBy(who).replace(/^An agent$/, "an agent")}`]);
  const finished = (task.status === "done" || task.status === "dropped") && task.finishedAt !== null;
  fact("ID", "id", task.ref);
  // Done or dropped says so once, with its day, under the row of actions:
  // not again here (Batch 26, S-18). Its time is on its row and the trail;
  // an agent that finished it says so over its note, under the title (F-10).
  if (!finished) fact("Status", "status", statusName(task.status));
  fact("Made", "made", "made ", when(task.createdAt), ...by(task.origin));
  if (task.approvedAt) fact("Approved", "approved", "approved ", when(task.approvedAt));
  root.replaceChildren(facts);
}

// What the lists do ------------------------------------------------------------

export function installLists(shell: Shell): void {
  const { tabs, view } = shell.parts;
  // The list itself can hold the keys, on no row, when the open task left it (F-4). No ring: style.css.
  view.tabIndex = -1;
  view.addEventListener("focusin", (event) => {
    if (event.target === view) return;
    lists.gap = null;
    // The keys came into the groups by a click or a key: what they are on, or
    // the row or group name it belongs to, is now their one Tab stop.
    const el = event.target as HTMLElement;
    if (!el.closest(".group")) return;
    const stop = el.matches(STOPS) ? el : (el.closest<HTMLElement>(ANY_ROW) ?? (el.matches(".group-fewer") ? nameOf(el) : null));
    if (!stop) return;
    if (stop.tabIndex !== 0) toStop(view, stop);
    // Already the stop (the open row, say, or the first): now the keys have been there (R-1).
    else lists.stop = stop.dataset.focusKey ?? null;
  });
  // A title cut short shows whole when pointed at (F-33); one that fits has no tooltip.
  view.addEventListener("mouseover", (event) => {
    const title = (event.target as HTMLElement).closest<HTMLElement>(".row-title");
    if (!title) return;
    if (title.scrollWidth > title.clientWidth) title.title = title.textContent ?? "";
    else title.removeAttribute("title");
  });

  // The pointer, and the click that lands where the list just moved under it
  // (W-1). Only while the pointer has stayed there: once it moves off or
  // leaves the list, the next click is aimed afresh.
  const near = (x: number, y: number) => settling !== null && Math.abs(x - settling.x) <= 4 && Math.abs(y - settling.y) <= 4;
  view.addEventListener("pointermove", (event) => {
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.over = true;
    if (!near(event.clientX, event.clientY)) settling = null;
  });
  view.addEventListener("pointerleave", () => {
    pointer.over = false;
    settling = null;
  });
  view.addEventListener(
    "click",
    (event) => {
      // Keys (Return or Space on a button) aren't the pointer: they stay with what they were on.
      if (settling === null || event.detail === 0) return;
      if (!near(event.clientX, event.clientY) || performance.now() >= settling.until) return;
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true },
  );

  tabs.addEventListener("click", (event) => {
    const tab = (event.target as HTMLElement).closest<HTMLElement>("[data-tab]")?.dataset.tab;
    if (tab === "tasks") void shell.show(tasksRequest(shell));
    else if (tab === "review" || tab === "decisions" || tab === "done") void shell.show({ tab });
  });

  // Batch 11, G-14, a change to how the person works: Tasks, Review and Done are one
  // Tab stop. Left and Right Arrow move to the tab beside (round from the
  // last to the first), Home and End to the first and last, and the tab the
  // keys reach is shown, as a click would.
  tabs.addEventListener("keydown", (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const all = [...tabs.querySelectorAll<HTMLElement>("[role='tab']")];
    const at = all.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!event.repeat) downFromTab(shell, all[at]!);
      return;
    }
    const to = { ArrowRight: (at + 1) % all.length, ArrowLeft: (at + all.length - 1) % all.length, Home: 0, End: all.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const tab = all[to]!;
    for (const other of all) other.tabIndex = other === tab ? 0 : -1;
    tab.focus();
    tab.click();
  });

  view.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const whose = target.closest<HTMLElement>(".whose-option")?.dataset.whose;
    if (isWhose(whose)) {
      rememberWhose(whose);
      void shell.show({ ...tasksRequest(shell), whose } as ViewRequest);
      return;
    }
    const heading = target.closest<HTMLElement>(".group-heading");
    if (heading) {
      const key = heading.closest<HTMLElement>(".group")?.dataset.group as GroupKey;
      if (isDecisionGroup(key)) {
        // The Decisions tab's groups (Batch 36): open and close as Tasks' do.
        setDecisionGroupOpen(key, !decisionGroupOpen(key));
        renderView(shell);
        return;
      }
      const today = shell.state.view?.today;
      if (today !== undefined) setOpen(key, !isOpen(key, today));
      renderView(shell);
      return;
    }
    const fewer = target.closest<HTMLElement>(".group-fewer");
    if (fewer) {
      const key = fewer.closest<HTMLElement>(".group")?.dataset.group as GroupKey;
      lists.expanded.delete(key);
      renderView(shell);
      // The keys go to the "N more" line now in its place.
      view.querySelector<HTMLElement>(`.group[data-group="${key}"] .group-more`)?.focus();
      return;
    }
    const more = target.closest<HTMLElement>(".group-more");
    if (more) {
      const group = more.closest<HTMLElement>(".group");
      const key = group?.dataset.group as GroupKey;
      lists.expanded.add(key);
      renderView(shell);
      // The keys stay in the list, on the first task the line had hidden.
      const next = view.querySelectorAll<HTMLElement>(`.group[data-group="${key}"] .row`)[SHOWN_IN_GROUP];
      if (next) {
        toStop(view, next);
        next.focus();
      }
      return;
    }
    if (target.closest(".row-done")) return; // Editing's.
    const row = target.closest<HTMLElement>(ANY_ROW);
    if (row) {
      toStop(view, row);
      openRow(shell, row);
    } else if (target === view && shell.state.selected !== null) {
      void shell.select(null); // A click on the empty part of the list closes the detail.
    } else if (target === view && shell.state.reminder !== null) {
      void shell.openReminder(null);
    } else if (target === view && shell.state.decision !== null) {
      void shell.openDecision(null);
    }
  });

  view.addEventListener("change", (event) => {
    const box = (event.target as HTMLElement).closest<HTMLInputElement>(".show-deferred input");
    if (!box) return;
    lists.showDeferred = box.checked;
    void shell.show({ ...tasksRequest(shell), showDeferred: box.checked } as ViewRequest);
  });

  view.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>(".row");
    // The arrows also go on from a group's heading, its "N more" line, its "Show fewer" and Clear all (G-8).
    const from = row ?? target.closest<HTMLElement>(".group-heading, .group-more, .group-fewer, .review-clear-all");
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && (from || target === view)) {
      event.preventDefault();
      arrowTo(shell, nextStop(view, from, event.key === "ArrowDown"));
      return;
    }
    // Left goes from inside a group to its name, out of the Tab order now
    // (Batch 13, item 1): Return there opens or closes it, and Tab goes on to
    // its "Show fewer". In Review, to Clear all.
    if (event.key === "ArrowLeft" && !event.shiftKey && (row || target.matches(".group-more, .group-fewer"))) {
      const name = nameOf(target);
      if (!name) return;
      event.preventDefault();
      toStop(view, name);
      name.focus();
      return;
    }
    if (!row && target !== view) return;
    if (event.key === "Enter" && row && row.dataset.reminderId !== undefined && Number(row.dataset.reminderId) === shell.state.reminder) {
      // The open reminder's row: into its view, onto Approve, as Return takes the keys into an open task (G-2).
      event.preventDefault();
      const into = shell.parts.reminder.querySelector<HTMLElement>("[data-focus-key^='approve:'], button");
      if (into && !event.repeat) {
        // A quick second Return would press Approve: it waits a moment first, as an answer does (B36-S9).
        holdApprove();
        landOn(into);
      }
    } else if (event.key === "Enter" && row && row.dataset.decisionId !== undefined && Number(row.dataset.decisionId) === shell.state.decision) {
      // The open decision's row: into it, on its first button (a file, else an answer), as for a reminder.
      event.preventDefault();
      const into = shell.parts.decision.querySelector<HTMLElement>("button");
      if (into && !event.repeat) {
        holdAnswers();
        landOn(into);
      }
    } else if (event.key === "Enter" && row) {
      event.preventDefault();
      openRow(shell, row);
    } else if (event.key === "Escape" && shell.state.selected !== null) {
      event.preventDefault();
      void shell.select(null);
    } else if (event.key === "Escape" && shell.state.reminder !== null) {
      // A waiting reminder open: it closes, and the keys stay on its row.
      event.preventDefault();
      void shell.openReminder(null);
    } else if (event.key === "Escape" && shell.state.decision !== null) {
      // A decision open: it closes, and the keys stay on its row.
      event.preventDefault();
      void shell.openDecision(null);
    }
  });

  // With nothing holding the keys, the arrows start in the list.
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (document.activeElement !== document.body && document.activeElement !== null) return;
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const start = listStop(view);
    if (!start) return;
    event.preventDefault();
    start.focus();
  });

  // While a task is dragged, empty groups show (to drop on) and the list isn't redrawn under it.
  view.addEventListener("dragstart", () => {
    lists.dragging = true;
    view.classList.add("dragging");
  });
  const dragEnded = () => {
    if (!lists.dragging) return;
    lists.dragging = false;
    view.classList.remove("dragging");
    if (lists.drawAfterDrag) {
      lists.drawAfterDrag = false;
      renderView(shell);
    }
  };
  view.addEventListener("dragend", dragEnded);
  view.addEventListener("drop", () => setTimeout(dragEnded, 0));
}

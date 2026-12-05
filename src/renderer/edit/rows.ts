// What editing adds to the rows the lists draw (src/renderer/lists/): the
// done box, and dragging on the Tasks tab.
//
// The done box marks a task done, and on a done or dropped task brings it back.
// A tick marks it done at once, so closing the window or quitting right
// after loses nothing (Batch 10, review R-1). Its row stays where it was,
// ticked, for a moment (TICK_MS), and until the finish has answered, so the person
// sees it and nothing moves under the pointer until then (F-14). Ticking it
// again while it shows its tick takes the finish back, as Command-Z would:
// the task is open again, and the trail keeps both.
//
// Dragging up and down puts a task in its place within its day. Dropped
// among the tasks of another day, it takes that day as its due day, then
// goes where it was dropped. Dropped on a group (its heading, or a closed
// group), it takes the group's day:
// - Today: due today. Tomorrow: due tomorrow.
// - Upcoming: due a week from today.
// - No date: no due day, and no defer day either.
// - Past due: not a place to drop a task (only its own tasks move there).
// A defer day later than the new due day is cleared, so the task shows, and
// the notice says it is no longer deferred.
//
// Two drops would change a day nobody meant to change, so they are refused,
// and the notice says why when the drag ends there:
// - In Past due, a task moves only among the tasks due the same day: a
//   deadline never moves to another past day.
// - In Today, a task with no due day (its defer day has come) stays below
//   the tasks due today rather than becoming due today.
import { addDays, timeGroup, TIME_GROUPS } from "../../store/groups.ts";
import type { Change, Day, GroupKey, Row, TaskId, TimeGroup } from "../../window/contract.ts";
import { isKept, keepTicking, stopTicking } from "../lists/index.ts";
import type { Shell } from "../shell/shell.ts";
import { daySaid, nextWeek } from "./days.ts";
import type { Edits, Tick } from "./edits.ts";
import { named } from "./notices.ts";

/** Where a dragged task would land. */
interface Spot {
  group: TimeGroup;
  /** Its place among the group's other tasks, or null for the group itself (its heading, a closed group). */
  at: number | null;
  /** What shows where it would land, and how. */
  mark: HTMLElement;
  how: "drop-before" | "drop-after" | "drop-into";
}

/** What dropping does: the changes, and the task it was just before in its day (to put it back on undo). */
interface Plan {
  changes: Change[];
  anchor: TaskId | null;
  due: Day | null;
  /** It was hidden until its defer day, and the drop clears that day. */
  undeferred: boolean;
}

/** A task an agent handed back, open: drawn first in its group (Batch 25, F-1; src/renderer/lists/, handedBackFirst). */
const waitsOnYou = (row: Row) => row.handedBack != null && row.status === "open";

/** A drop refused, with why in plain words. */
interface Refused {
  refused: string;
}

const isTimeGroup = (key: string | undefined): key is TimeGroup => TIME_GROUPS.includes(key as TimeGroup);

/** How long a tick shows before its row leaves. */
export const TICK_MS = 500;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function installRows(shell: Shell, edits: Edits): void {
  const view = shell.parts.view;
  const rows = () => shell.state.view?.groups.flatMap((g) => g.rows) ?? [];
  const rowOf = (el: Element | null): Row | undefined => {
    const id = Number(el?.closest<HTMLElement>(".row[data-task-id]")?.dataset.taskId);
    return rows().find((r) => r.id === id);
  };
  const groupRows = (key: GroupKey) => shell.state.view?.groups.find((g) => g.key === key)?.rows ?? [];
  const onTasks = () => "tab" in shell.state.request && shell.state.request.tab === "tasks";

  // The done box ------------------------------------------------------------

  /** Rows showing their tick, by task: the finish on its way or just made, and the task as its row showed it. */
  const ticked = new Map<TaskId, { tick: Tick; row: Row }>();
  view.addEventListener("change", (event) => {
    const box = event.target;
    if (!(box instanceof HTMLInputElement) || !box.classList.contains("row-done")) return;
    const id = Number(box.closest<HTMLElement>(".row[data-task-id]")?.dataset.taskId);
    const showing = ticked.get(id);
    if (showing) {
      // Ticked again while it shows its tick: the finish is taken back, as Command-Z would.
      ticked.delete(id);
      keepTicking(shell, showing.row, false);
      void showing.tick.takeBack().finally(() => stopTicking(shell, id));
      return;
    }
    // Its finish is being taken back: it stays as it is until that is done.
    if (isKept(id)) {
      box.checked = false;
      return;
    }
    const task = rowOf(box);
    if (!task) return;
    if (task.status === "done" || task.status === "dropped") {
      void edits.restore(task);
      return;
    }
    keepTicking(shell, task, true);
    const tick = edits.tick(task);
    const mine = { tick, row: task };
    ticked.set(task.id, mine);
    void Promise.all([tick.finished.catch(() => false), pause(TICK_MS)]).then(() => {
      if (ticked.get(task.id) !== mine) return; // Taken back meanwhile.
      ticked.delete(task.id);
      stopTicking(shell, task.id);
    });
  });

  // Dragging ----------------------------------------------------------------

  let dragged: Row | null = null;
  let marked: HTMLElement | null = null;
  /** Why the window wouldn't take the drag where it is now, said if it is let go there. */
  let refusal: string | null = null;

  const unmark = () => {
    marked?.classList.remove("drop-before", "drop-after", "drop-into");
    marked = null;
  };
  const end = () => {
    unmark();
    for (const el of view.querySelectorAll(".row.dragging")) el.classList.remove("dragging");
    dragged = null;
    refusal = null;
  };

  const spotAt = (event: DragEvent): Spot | null => {
    if (!dragged || !onTasks()) return null;
    const target = event.target instanceof Element ? event.target : null;
    const section = target?.closest<HTMLElement>(".group[data-group]");
    const key = section?.dataset.group;
    if (!section || !isTimeGroup(key)) return null;
    const row = target?.closest<HTMLElement>(".row[data-task-id]");
    if (!row || !section.contains(row)) return { group: key, at: null, mark: section, how: "drop-into" };
    const id = Number(row.dataset.taskId);
    if (id === dragged.id) return null;
    const others = groupRows(key).filter((r) => r.id !== dragged!.id);
    const i = others.findIndex((r) => r.id === id);
    if (i < 0) return null;
    const box = row.getBoundingClientRect();
    const after = event.clientY > box.top + box.height / 2;
    return { group: key, at: after ? i + 1 : i, mark: row, how: after ? "drop-after" : "drop-before" };
  };

  const plan = (task: Row, spot: Spot): Plan | Refused | null => {
    const today = edits.today();
    const from = timeGroup(task, today);
    if (from === null) return null;
    if (spot.group === "past_due" && from !== "past_due") return null;
    const own = groupRows(from);
    const at = own.findIndex((r) => r.id === task.id);
    const next = own[at + 1];
    const anchor = at >= 0 && next && next.due === task.due ? next.id : null;

    // A task handed back is drawn first in its group, wherever it is kept, so
    // it is no neighbour to drop beside: a drop above or under it lands right
    // under it, at the top of the rest, as drawn (reviewer, R-11). Dragged
    // itself within its group, it stays first, and says why.
    if (waitsOnYou(task) && spot.group === from && spot.at !== null) {
      return { refused: `${named(task.title)} waits on your answer, so it stays first in its group.` };
    }
    const others = groupRows(spot.group).filter((r) => r.id !== task.id);
    const firsts = others.filter(waitsOnYou).length;
    const place = spot.at === null ? null : Math.max(spot.at, firsts);
    const above = place === null || place - 1 < firsts ? undefined : others[place - 1];
    const below = place === null ? undefined : others[place];
    const groupDay: Partial<Record<TimeGroup, Day | null>> = { today, tomorrow: addDays(today, 1), no_date: null };

    const sameDay = below?.due === task.due || above?.due === task.due;
    if (place !== null && spot.group === from && !sameDay) {
      if (place === at) return null; // Where it already is.
      if (from === "past_due") {
        return { refused: `In Past due, ${named(task.title)} moves only among tasks due the same day. To give it another day, change its due day.` };
      }
      if (from === "today" && task.due === null) {
        return { refused: `${named(task.title)} has no due day, so it stays below the tasks due today. To put it among them, give it a due day.` };
      }
    }

    let due: Day | null;
    if (spot.at === null) {
      if (spot.group === from) return null;
      due = spot.group === "upcoming" ? nextWeek(today) : (groupDay[spot.group] ?? null);
    } else if (spot.group === from && sameDay) {
      due = task.due;
    } else if (spot.group in groupDay) {
      due = groupDay[spot.group] ?? null;
    } else {
      // Upcoming and Past due hold many days: the day of the tasks it was dropped next to.
      const near = (below ?? above)?.due ?? null;
      due = near ?? (spot.group === from ? task.due : nextWeek(today));
    }
    const clearDefer = task.deferUntil !== null && (spot.group === "no_date" || (due !== null && task.deferUntil > due));

    const changes: Change[] = [];
    if (due !== task.due || clearDefer) {
      changes.push({ op: "update", id: task.id, changes: { ...(due !== task.due ? { due } : {}), ...(clearDefer ? { deferUntil: null } : {}) } });
    }
    let before: TaskId | null | undefined;
    if (spot.at === null) before = undefined;
    else if (below && below.due === due) before = below.id;
    else if ((above && above.due === due) || due === task.due) before = null;
    if (before !== undefined && !(changes.length === 0 && before === anchor)) changes.push({ op: "move", id: task.id, before });
    return changes.length > 0 ? { changes, anchor, due, undeferred: clearDefer && task.deferred } : null;
  };
  const planned = (task: Row, spot: Spot): Plan | null => {
    const p = plan(task, spot);
    return p !== null && "changes" in p ? p : null;
  };

  view.addEventListener("dragstart", (event) => {
    const el = event.target instanceof Element ? event.target.closest<HTMLElement>(".row[data-task-id]") : null;
    const task = rowOf(el);
    // Only the Tasks tab is in an order the person arranges, and only open tasks are in it. Anywhere
    // else the drag goes on with nowhere to land: it is never cancelled here, because the
    // lists mark the view as dragging until it ends (src/renderer/lists/).
    if (!el || !task || !onTasks() || timeGroup(task, edits.today()) === null) return;
    dragged = task;
    el.classList.add("dragging");
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", task.ref);
    }
  });

  view.addEventListener("dragover", (event) => {
    const spot = spotAt(event);
    unmark();
    const p = spot && dragged ? plan(dragged, spot) : null;
    refusal = p !== null && "refused" in p ? p.refused : null;
    if (!spot || !dragged || !p || "refused" in p) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    spot.mark.classList.add(spot.how);
    marked = spot.mark;
  });

  view.addEventListener("dragleave", (event) => {
    if (!(event.relatedTarget instanceof Node) || !view.contains(event.relatedTarget)) {
      unmark();
      refusal = null;
    }
  });

  view.addEventListener("drop", (event) => {
    event.preventDefault();
    const spot = spotAt(event);
    const task = dragged;
    end();
    if (!spot || !task) return;
    const p = planned(task, spot);
    if (!p) return;
    void edits.run(`moving ${named(task.title)}`, p.changes, p.anchor).then((result) => {
      if (!result?.ok) return;
      const said: string[] = [];
      if (p.due !== task.due) said.push(p.due === null ? "no longer has a due day" : `is now due ${daySaid(p.due, edits.today())}`);
      if (p.undeferred) said.push("is no longer deferred");
      if (said.length > 0) shell.say(`${named(task.title)} ${said.join(" and ")}.`);
    });
  });

  view.addEventListener("dragend", () => {
    // Let go where the window wouldn't take it: say why.
    if (dragged && refusal) shell.say(refusal);
    end();
  });
}

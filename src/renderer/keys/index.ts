// The window's keys (Batch 9, item 11), so the person can run their list without the
// mouse. The table of keys is table.ts; the menu shows each one and, picked
// with the pointer, sends its command here (src/main/menu.ts).
//
// The lists keep their own keys on the rows: Up and Down move, Left goes to
// the group's name, Return opens, Escape closes (src/renderer/lists/). This
// adds the rest:
// - Space on a row ticks it, as a click on its box does (Batch 13, item 1, a
//   change to how the person works: the boxes are no longer Tab stops). On a done or
//   dropped task that brings it back. On a task waiting for the person's OK it says
//   so, as every key does there. On the open task's row, Return takes the
//   keys into its details, on the first control in its row of actions, else
//   its title (Batch 11, G-2).
// - Escape leaves the box that has the keys. Out of a box, it closes the
//   open task, and then leaves a search. The keys never go nowhere (G-4):
//   from a box in the details, they go back to the task's row; from Add a
//   task or Search, back where they were before, else the list. A key that
//   shows another list (a tab, the switch) while nothing has the keys puts
//   them in it, on its row Tab reaches. What lands them is land.ts.
// - T, W and D defer, as before (they were editing's): until tomorrow, a
//   week from today, or the keys go to Defer until to type a day.
// - The Command keys in table.ts: the tabs, the switch, Show deferred, open,
//   close, next, previous, Start, Mark done, Drop, Looks good, Reopen and
//   the three defers.
//
// Looks good and Reopen (Batch 26, A-5) press the buttons of a task an agent
// finished, in Review's "Finished by agents": the open task's, else those on
// the row with the keys. The button's own guard holds a second press while
// the first is on its way. Once it is done, the task has left Review and the
// keys are on the next row, so the two keys do nothing for SETTLE_MS, as a
// pointer's click at a spot that just changed (reviewer, R-1): a key pressed
// twice acts once, and a press a moment later acts again.
//
// Start (Command-R) presses the open task's own Start button
// (src/renderer/start/), so it starts the agent the button names, in Rex,
// as a click would. Only on the open task: the person sees which agent first. Where
// the task has no Start, it says the pane's own words why; on a task waiting
// for the person's OK, it says so, as every key does there.
//
// What a key changes, it changes the way the window's own buttons do
// (src/renderer/edit/edits.ts), so Command-Z takes it back and the line at
// the bottom says what was done. It acts on the open task, the one the person sees
// in the pane, else on the row the keys are on in the list. A task that
// waits for the person's OK is changed by no key, open or not: a run nobody watched
// made it, so only its buttons act on it, as only a click approves it
// (security review, W-1). The key says so in a notice (Batch 11, G-13),
// which sits in the list's corner, never over Approve (Batch 10).
//
// When the open task leaves the list (done, dropped, deferred, given to an
// agent, started) while its row has the keys, the pane keeps it, and the
// keys wait in the list on no row, so its ring is on no other task (Batch
// 10, F-4; src/renderer/lists/, listGap). T, W and D still act on the open
// task. Down then opens the row now in its place, and Up the one above, so
// no task is skipped.
//
// A key that changes a task or moves in the list does nothing while a box
// has the keys: those keys are the box's (Command-Delete deletes to the
// start of the line there). Escape leaves the box first. The notes, read
// with their links, count as a box for the keys without Command: a letter
// there types into the notes, and Escape leaves them.
import { addDays } from "../../store/groups.ts";
import type { KeyCommand, Task, TaskId, WindowCommand, Whose } from "../../window/contract.ts";
import { named } from "../../window/words.ts";
import { stillDoing } from "../agents/index.ts";
import { nextWeek } from "../edit/days.ts";
import { typing } from "../edit/dom.ts";
import { installedEdits } from "../edit/edits.ts";
import { focusDefer, leaveSearch } from "../edit/index.ts";
import { arrowStops, arrowTo, keysBack, keysBackIfLost, keysToRow, listGap, listStop, toStop, WHOSE_KEY, type KeysWere } from "../lists/index.ts";
import type { Shell } from "../shell/shell.ts";
import { firstAction, startOff } from "../start/index.ts";
import { SETTLE_MS } from "../waiting/index.ts";
import { installLanding, keysNowhere, landOn } from "./land.ts";
import { ALL_KEYS, chordOf, pressed } from "./table.ts";

/** A task a key acts on. */
interface Target {
  id: TaskId;
  title: string;
  status: Task["status"];
  /** It waits for the person's OK: no key changes it, open or not (its buttons do). */
  waiting: boolean;
}

const COMMANDS = new Set<WindowCommand>(ALL_KEYS.map((key) => key.command));
const CHORDS = ALL_KEYS.map((key) => ({ key, chord: chordOf(key.accelerator) }));
/** The single letters that act without Command (T, W and D), read from each key's `plain` in the table. */
const LETTERS = new Map<string, KeyCommand>(
  ALL_KEYS.flatMap((key) => (key.plain && /^[A-Z]$/.test(key.plain) ? [[key.plain.toLowerCase(), key.command] as const] : [])),
);
/** The keys that change a task: held down, they act once. */
const CHANGES = new Set<KeyCommand>(["start", "mark-done", "drop", "looks-good", "reopen", "defer-tomorrow", "defer-week", "defer-day"]);
/** The keys that show another list: a tab, the switch, Show deferred. */
const LISTS = new Set<KeyCommand>(["show-tasks", "show-review", "show-decisions", "show-done", "show-mine", "show-agents", "show-all", "show-deferred"]);
type ListCommand = "show-tasks" | "show-review" | "show-decisions" | "show-done" | "show-mine" | "show-agents" | "show-all" | "show-deferred";
const isList = (command: KeyCommand): command is ListCommand => LISTS.has(command);

/** What a key with Command says when there is no task for it. */
export const NO_TASK = "Open a task first.";

/**
 * The words for a task a key leaves alone because it waits for the person's OK (Batch
 * 11, G-13). They name no key: the menu's items for it are greyed, but a
 * pick that reached the window anyway says the same (review, R-3).
 */
export const waitingWords = (title: string) => `${named(title)} waits for your OK. Approve it first.`;

/** What Looks good's and Reopen's keys say on a task that has neither (Batch 26, A-5). */
export const NOT_IN_REVIEW = "Looks good and Reopen are for a task an agent finished, in Review.";

/** The words for a task a key can't change because it is done or dropped. */
export const finishedWords = (target: Target) => `${named(target.title)} is ${target.status === "dropped" ? "dropped" : "done"} already.`;

const finished = (target: Target) => target.status === "done" || target.status === "dropped";

export function installKeys(shell: Shell): void {
  const { view, tabs, tools } = shell.parts;
  installLanding();

  /** Where the keys were before they went to Add a task or Search, so Escape there takes them back (G-4). */
  let beforeTools: KeysWere | null = null;
  tools.addEventListener("focusin", (event) => {
    const from = event.relatedTarget;
    // From one of the tools to another: where the person was before is still where they were.
    if (from instanceof Node && tools.contains(from)) return;
    beforeTools = from instanceof HTMLElement ? { el: from, key: from.closest<HTMLElement>("[data-focus-key]")?.dataset.focusKey ?? null } : null;
  });

  /** The row the keys are on in the list, if they are. */
  const rowWithKeys = (): HTMLElement | null => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !view.contains(active)) return null;
    return active.closest<HTMLElement>(".row[data-task-id]");
  };
  const rowOf = (id: TaskId) => view.querySelector<HTMLElement>(`.row[data-task-id="${id}"]`);
  const rows = () => [...view.querySelectorAll<HTMLElement>(".row[data-task-id]")];

  /** Put the keys on a row: the list's one Tab stop, as the lists keep it. */
  const keysTo = (row: HTMLElement) => {
    toStop(view, row);
    row.focus();
  };

  /** The open task, else the row the keys are on. */
  const target = (): Target | null => {
    const task = shell.state.detail?.task;
    if (task) return { id: task.id, title: task.title, status: task.status, waiting: task.waitingForOk };
    const row = rowWithKeys();
    if (!row) return null;
    const id = Number(row.dataset.taskId);
    const drawn = shell.state.view?.groups.flatMap((g) => g.rows).find((r) => r.id === id);
    if (!drawn) return null;
    return { id, title: drawn.title, status: drawn.status, waiting: drawn.waitingForOk };
  };


  /** The task a key can change: its target, if it is open or in progress. Else it says why (Command keys and the menu) or stays quiet (one letter with no task). */
  const changeable = (say: boolean): Target | null => {
    const t = target();
    if (!t) {
      if (say) shell.say(NO_TASK);
      return null;
    }
    // Waiting for the person's OK: one letter too says why nothing happened (G-13).
    // The notice sits in the list's corner, never over Approve (Batch 10).
    if (t.waiting) {
      shell.say(waitingWords(t.title));
      return null;
    }
    if (finished(t)) {
      if (say) shell.say(finishedWords(t));
      return null;
    }
    return t;
  };

  const onTasks = () => "tab" in shell.state.request && shell.state.request.tab === "tasks";
  /** Press a tab, as a click does: Tasks comes back as the person left it. */
  const pressTab = (tab: "tasks" | "review" | "decisions" | "done") => tabs.querySelector<HTMLElement>(`[data-tab="${tab}"]`)?.click();

  const showWhose = (whose: Whose) => {
    if (onTasks()) {
      view.querySelector<HTMLElement>(`.whose-option[data-whose="${whose}"]`)?.click();
      return;
    }
    // Kept as a click on the switch keeps it, so the Tasks tab opens on it.
    try {
      localStorage.setItem(WHOSE_KEY, whose);
    } catch {
      // No storage: the tab opens where it was.
    }
    pressTab("tasks");
  };

  const toggleDeferred = () => {
    if (onTasks()) {
      view.querySelector<HTMLInputElement>(".show-deferred input")?.click();
      return;
    }
    // From another tab: Tasks, with the deferred ones in view.
    pressTab("tasks");
    const now = shell.state.request;
    if ("tab" in now && now.tab === "tasks" && !now.showDeferred) void shell.show({ ...now, showDeferred: true });
  };

  /**
   * The keys from the list into the open task's details: the first control
   * in its row of actions (Start, else Mark done or Bring back), else its
   * title (G-2). Escape there brings them back to its row.
   */
  const intoDetails = () => landOn(firstAction(shell) ?? shell.parts.fields.querySelector<HTMLElement>(".edit-title"));

  const open = () => {
    // With the keys nowhere: the list's Tab stop if it is a row, else its first row.
    const stop = listStop(view);
    const row = rowWithKeys() ?? (shell.state.detail ? null : stop?.matches(".row[data-task-id]") ? stop : view.querySelector<HTMLElement>(".row[data-task-id]"));
    if (!row) return;
    const id = Number(row.dataset.taskId);
    // Already open: into its details.
    if (shell.state.detail?.task.id === id && shell.state.selected === id) return void intoDetails();
    keysTo(row);
    void shell.select(id);
  };

  const close = async () => {
    const id = shell.state.selected;
    if (id === null) return;
    await shell.select(null);
    // The keys go to its row, so the arrows go on from there.
    const row = rowOf(id);
    if (row) keysTo(row);
  };

  /**
   * Down or Up from a task that left the list while its row had the keys:
   * the first stop after the row above where it was (the row now in its
   * place, or a closed heading or "N more" line before it), or the last stop
   * before the row now in its place (G-8). At either end, the nearest stop.
   */
  const fromGap = (gap: number, down: boolean) => {
    const all = rows();
    const stops = arrowStops(view);
    const above = all[gap - 1];
    const below = all[gap];
    const at = down ? (above ? stops.indexOf(above) : -1) + 1 : (below ? stops.indexOf(below) : stops.length) - 1;
    arrowTo(shell, stops[Math.max(0, Math.min(stops.length - 1, at))] ?? null);
  };

  /** Next Task and Previous Task, from the menu or their keys: row to row, never onto a heading. */
  const move = (down: boolean) => {
    const all = rows();
    if (all.length === 0) return;
    const clamp = (i: number) => all[Math.max(0, Math.min(all.length - 1, i))];
    // From a task that left the list: Down is the row now in its place, Up the one above.
    const gap = listGap(shell);
    let next: HTMLElement | undefined;
    if (gap !== null) next = clamp(down ? gap : gap - 1);
    else {
      const from = rowWithKeys() ?? (shell.state.selected === null ? null : rowOf(shell.state.selected));
      const at = from ? all.indexOf(from) : -1;
      next = at < 0 ? (down ? all[0] : all.at(-1)) : clamp(at + (down ? 1 : -1));
    }
    if (!next) return;
    keysTo(next);
    // With a task open, it follows the keys, as with the arrows.
    if (shell.state.detail !== null) void shell.select(Number(next.dataset.taskId));
  };

  const deferDay = async (say: boolean) => {
    const t = changeable(say);
    if (!t) return;
    if (shell.state.selected !== t.id) await shell.select(t.id);
    focusDefer();
  };

  /** Press the open task's Start, as a click does; or say why it has none. */
  const start = () => {
    if (shell.state.detail === null) {
      shell.say(NO_TASK);
      return;
    }
    // Waiting for the person's OK: it says so, as every other key does (changeable).
    if (shell.state.detail.task.waitingForOk) return shell.say(waitingWords(shell.state.detail.task.title));
    const box = shell.parts.start;
    const button = box.querySelector<HTMLButtonElement>(".start-button");
    if (button) {
      // Disabled while a start is on its way: one at a time. Greyed because its agent isn't here: why (Batch 13, L-4).
      const off = startOff(shell);
      if (off !== null) shell.say(off);
      else if (!button.disabled) button.click();
      return;
    }
    // In progress, done, dropped or waiting for the person's OK: the pane's own words.
    const why = box.querySelector(".start-note, .start-status")?.textContent?.trim();
    if (why) shell.say(/[.!?]$/.test(why) ? why : `${why}.`);
  };

  /**
   * Looks good or Reopen: the button itself pressed, as a click does, so its
   * guard holds a second press. The open task's in its row of actions, else
   * the one on the row with the keys. A task waiting for the person's OK is
   * left alone, as by every key (W-1); one with no such button says why.
   * A press while the last one settles does nothing (R-1).
   */
  let reviewSettles = 0;
  const pressReview = (command: "looks-good" | "reopen", say: boolean) => {
    if (performance.now() < reviewSettles) return;
    const t = target();
    if (!t) {
      if (say) shell.say(NO_TASK);
      return;
    }
    if (t.waiting) return shell.say(waitingWords(t.title));
    const where = shell.state.detail?.task.id === t.id ? shell.parts.detail : rowOf(t.id);
    const button = where?.querySelector<HTMLButtonElement>(command === "looks-good" ? ".review-looks-good, .row-looks-good" : ".review-reopen, .row-reopen");
    if (!button) {
      if (say) shell.say(NOT_IN_REVIEW);
      return;
    }
    button.click();
    // Settling while it is on its way, and for SETTLE_MS once it is done.
    reviewSettles = Infinity;
    const settle = () => void (reviewSettles = performance.now() + SETTLE_MS);
    void (stillDoing(button) ?? Promise.resolve()).then(settle, settle);
  };

  /**
   * Space on a row: its box, as a click on it does (Batch 13, item 1). A task
   * waiting for the person's OK: it says so, as every key does there (G-13).
   */
  const tick = (row: HTMLElement) => {
    const id = Number(row.dataset.taskId);
    const drawn = shell.state.view?.groups.flatMap((g) => g.rows).find((r) => r.id === id);
    if (drawn?.waitingForOk) return shell.say(waitingWords(drawn.title));
    row.querySelector<HTMLInputElement>(".row-done")?.click();
  };

  /** Show another list, as a click on its tab or switch does. */
  const showList = (command: ListCommand) => {
    switch (command) {
      case "show-tasks":
        return pressTab("tasks");
      case "show-review":
        return pressTab("review");
      case "show-decisions":
        return pressTab("decisions");
      case "show-done":
        return pressTab("done");
      case "show-mine":
        return showWhose("mine");
      case "show-agents":
        return showWhose("agents");
      case "show-all":
        return showWhose("all");
      case "show-deferred":
        return toggleDeferred();
    }
  };

  /** Do what a key or a menu item asks. `say`: a Command key or the menu, which say why when there is nothing to do. */
  const run = async (command: KeyCommand, say = true) => {
    // Leave a box first, as a click elsewhere would, so what was typed is kept.
    if (typing()) (document.activeElement as HTMLElement).blur();
    if (isList(command)) {
      // With nothing holding the keys, they land in the list shown, on its row
      // Tab reaches, as from a row (G-4). From a row or a tab, they stay there.
      const nowhere = keysNowhere();
      showList(command);
      if (nowhere) keysBack(shell, null);
      // From a task's details: the task may close with the new list, and the keys then land in it (B40-4).
      else keysBackIfLost(shell);
      return;
    }
    const edits = installedEdits();
    switch (command) {
      case "open-task":
        return open();
      case "close-task":
        return close();
      case "next-task":
        return move(true);
      case "previous-task":
        return move(false);
      case "start":
        return start();
      case "mark-done": {
        const t = changeable(say);
        if (t && edits) await edits.finish(t);
        return;
      }
      case "drop": {
        const t = changeable(say);
        if (t && edits) await edits.drop(t);
        return;
      }
      case "looks-good":
      case "reopen":
        return pressReview(command, say);
      case "defer-tomorrow":
      case "defer-week": {
        const t = changeable(say);
        if (!t || !edits) return;
        const today = edits.today();
        await edits.deferTo(t, command === "defer-tomorrow" ? addDays(today, 1) : nextWeek(today));
        return;
      }
      case "defer-day":
        return deferDay(say);
      default:
        // A command added to the table and not handled here fails to compile.
        return command satisfies never;
    }
  };

  // The menu, picked with the pointer.
  shell.api.onCommand((command) => {
    if (COMMANDS.has(command)) void run(command as KeyCommand);
  });

  // Before the lists' own keys: from an open task that left the list while
  // its row had the keys, the arrows go on from where it was. Return on the
  // open task's row takes the keys into its details (G-2); on any other row,
  // the lists open it.
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.key === "Enter") {
        const onRow = event.target instanceof HTMLElement && event.target.matches(".row[data-task-id]");
        if (!onRow || Number((event.target as HTMLElement).dataset.taskId) !== shell.state.detail?.task.id) return;
        event.preventDefault();
        // A held Return: the first press goes in, and the repeats press nothing there (land.ts).
        if (!event.repeat) intoDetails();
        return;
      }
      const gap = listGap(shell);
      if ((event.key !== "ArrowDown" && event.key !== "ArrowUp") || gap === null) return;
      event.preventDefault();
      fromGap(gap, event.key === "ArrowDown");
    },
    { capture: true },
  );

  document.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    const inBox = typing(event.target);
    // The notes, read with their links: a box to the keys without Command.
    // A key that types there has gone to the box already (src/renderer/links/).
    const inNotes = !inBox && event.target instanceof HTMLElement && event.target.closest(".edit-notes-read") !== null;
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey;

    // Escape leaves a box. A box with an Escape of its own has used it
    // already (it left a part of the task, or the add box): this is for
    // the rest, a list to pick from among them. Then the keys go back where
    // the person was (G-4): from the open task's details, to its row; from Add a task
    // or Search, to where they were before, else the list.
    if (plain && event.key === "Escape") {
      if (inBox || inNotes) {
        const box = event.target as HTMLElement;
        if (!event.defaultPrevented && document.activeElement === box) {
          event.preventDefault();
          box.blur();
        }
        if (!keysNowhere()) return;
        if (tools.contains(box)) {
          const were = beforeTools;
          beforeTools = null;
          keysBack(shell, were);
        } else if (shell.parts.detail.contains(box) && shell.state.detail !== null) keysToRow(shell, shell.state.detail.task.id);
        else if (shell.parts.decision.contains(box) && shell.state.decision !== null) {
          // From the open decision's box (Batch 36): back to its row.
          const row = view.querySelector<HTMLElement>(`.row[data-decision-id="${shell.state.decision}"]`);
          if (row) keysTo(row);
        }
        return;
      }
      if (event.defaultPrevented) return;
      if (shell.state.selected !== null) {
        event.preventDefault();
        void close();
      } else if (shell.state.decision !== null) {
        // A decision open (Batch 36): it closes, as a task does.
        event.preventDefault();
        void shell.openDecision(null);
      } else if (leaveSearch()) event.preventDefault();
      return;
    }
    if (event.defaultPrevented) return;

    const hit = CHORDS.find((c) => pressed(c.chord, event));
    if (hit) {
      // Keys that change a task or move in the list are the box's while it has the keys.
      if (inBox && !hit.key.fromBox) return;
      event.preventDefault();
      // A key held down repeats: never for one that changes a task, or a
      // held Command-Return would mark one task after another done.
      if (!event.repeat || !CHANGES.has(hit.key.command)) void run(hit.key.command);
      return;
    }

    if (!plain || inBox || inNotes) return;
    const onRow = event.target instanceof HTMLElement && event.target.matches(".row[data-task-id]");
    if (event.key === " " && onRow) {
      event.preventDefault();
      // Held down, it ticks once: a second tick in its moment would take it back.
      if (!event.repeat) tick(event.target as HTMLElement);
      return;
    }
    const command = LETTERS.get(event.key.toLowerCase());
    // One letter on its own stays quiet when there is no task for it.
    if (!command || !changeable(false)) return;
    event.preventDefault();
    if (!event.repeat) void run(command, false);
  });
}

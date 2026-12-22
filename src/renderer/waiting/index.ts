// Review's "Waiting for your OK" (spec, "Review", and "Safety" rules 1 and 3):
// a task an agent made in a run nobody watched, which no agent may act on
// until you approve it here.
//
// - Each row in the group gets Dismiss, after who made it and its due day
//   (the lists draw those, the day as the Tasks tab does). It is the row's own button (the agents' ownButton):
//   a click, Return or Space drops the task and doesn't open it. It goes to
//   Done, where Bring back returns it, still waiting: only approving clears
//   that. Command-Z brings it back the same way (Batch 6): Dismiss goes
//   through editing's changes, so undo takes it back like any other. A click
//   anywhere else on the row opens the task.
// - Approve is not on the row (security review, W-1 and W-2): a row shows
//   only part of the task and can move under the pointer when another
//   arrives. It is in the open task's box (waitingBox), which editing puts
//   right under the whole title and notes, with the task's settings after
//   it, so it shows without scrolling in the window at the size it opens at
//   with a few lines of notes. It approves that task and no other. It goes through window.tasks.review(), the window's own
//   door. Agents may act on the task from then on. It can't be undone (the
//   store never makes a task wait again), and the button's tooltip says so.
//   Nothing asks a question.
// - That it waits is said once, calmly, under the row of actions
//   (src/renderer/start/state.ts; Batch 10, F-17). The box says which agent
//   made it, in what kind of run nobody watched, when, and what that agent
//   was working on, in plain words with no numbers (Batch 25, F-26), and has
//   Approve as its main button. That task's title may be the run's own
//   words, so it is set apart in quote marks and its own weight, never run
//   into the app's sentence (W-5), and never drawn like a box to type in. The run may still be going and
//   may change that title, so its line is always one line, cut short, with
//   the whole title in its tooltip: nothing an agent writes moves Approve
//   (retest, R-1).
// - When the open task's Approve comes under a resting pointer (the pane was
//   drawn again, or another task opened), a click at that spot is ignored for
//   SETTLE_MS, unless the pointer moved first, as in Review's list (W-1, R-1).
//   The same holds for a link in the notes and a button that opens one
//   (src/renderer/links/): a session's write, or Approve's own click, can
//   bring one where the person was about to click something else. So too
//   whatever comes under the pointer where it just clicked the open task's
//   Looks good or Reopen (Bring back, Mark done, Start's list): a double
//   click does the one thing (Batch 25 review, R-1).
//
// Everything an agent wrote (a task's title) goes in as text, never as HTML.
import type { Change, Detail, Row, SessionRecord } from "../../window/contract.ts";
import { named } from "../../window/words.ts";
import { ownButton } from "../agents/index.ts";
import { make } from "../edit/dom.ts";
import { installedEdits } from "../edit/edits.ts";
import { approvedNoUndo } from "../edit/notices.ts";
import { agentName, byName, byWords, forTask, fullTime } from "../lists/words.ts";
import { pastInSentence } from "../trail/words.ts";
import type { Shell } from "../shell/shell.ts";
import { drawReminderParts } from "./reminders.ts";

/** Approve's tooltip. */
export const APPROVE_TIP = "Let agents work on it. Approving can't be undone.";
/** Dismiss's tooltip. */
export const DISMISS_TIP = "Drop it. It goes to Done, where you can bring it back.";

// The rows --------------------------------------------------------------------------

/** Drop it, as a change Command-Z can take back. */
async function dismiss(shell: Shell, row: Row): Promise<void> {
  const change: Change = { op: "drop", id: row.id };
  const edits = installedEdits();
  const result = edits ? await edits.run(`dismissing ${named(row.title)}`, [change]) : await shell.change(change);
  if (result?.ok) shell.say(`Dismissed ${named(row.title)}. It is in Done, where you can bring it back.`);
}

/** Add Dismiss to the "Waiting for your OK" rows under `root` (#view): tasks', and reminders' (Batch 34, reminders.ts). */
export function drawWaitingParts(shell: Shell, root: HTMLElement): void {
  drawReminderParts(shell, root);
  const group = shell.state.view?.groups.find((g) => g.key === "waiting");
  const section = root.querySelector<HTMLElement>('section.group[data-group="waiting"]');
  if (!group || !section) return;
  const rows = new Map(group.rows.map((row) => [row.id, row] as const));
  for (const li of section.querySelectorAll<HTMLElement>(".row[data-task-id]")) {
    const row = rows.get(Number(li.dataset.taskId));
    const meta = li.querySelector<HTMLElement>(".row-meta");
    if (!row || !meta) continue;
    const no = ownButton("Dismiss", "row-dismiss link-button", `dismiss:${row.id}`, () => dismiss(shell, row));
    no.title = DISMISS_TIP;
    // Which task it dismisses (G-6).
    no.setAttribute("aria-label", forTask("Dismiss", row.title));
    meta.append(no);
  }
}

// The detail --------------------------------------------------------------------------

/** "a run nobody watched", as a waiting reminder says it (B40-8); a watched one: "a hand-off", "a session". */
function runWords(session: Pick<SessionRecord, "handoff" | "attended">): string {
  if (!session.attended) return "a run nobody watched";
  return session.handoff ? "a hand-off" : "a session";
}

/** "today, 9:14 AM", "Nov 8, 7:55 PM", with the moment it means: never a bare weekday (Batch 25, F-8). */
function when(moment: string, now: Date): HTMLTimeElement {
  const el = make("time", "waiting-when", pastInSentence(moment, now));
  el.dateTime = moment;
  el.title = fullTime(moment);
  return el;
}

/** Why the next one of a repeating task waits: its words may be a run's. */
export const REPEATS_UNWATCHED = "It is the next one of a repeating task that a run nobody watched made or changed.";

/** Approve the open task: this one, whatever arrives in Review meanwhile. Command-Z right after says it can't be undone (review R-4). */
async function approve(shell: Shell, id: number, title: string): Promise<void> {
  const going = shell.api.review({ op: "approve", id });
  const edits = installedEdits();
  const result = await (edits ? edits.cantUndo(going, (r) => (r.ok ? approvedNoUndo(title) : null)) : going);
  if (result.message) shell.say(result.message, result.ok ? "worked" : "failed");
  await shell.reload();
}

/**
 * How long a click is ignored at the spot where a button just moved under
 * the resting pointer: Review's list (W-1) and the open task's Approve (R-1).
 * A click already on its way would land on a button the person never saw there.
 * Long enough for the eye to catch the move, short enough that a click the person
 * means after it goes through.
 */
export const SETTLE_MS = 500;

/** What is under a spot: its focus key ("approve:5", "row:5"), "link:" and where it goes for a link or a button that opens one, or null. */
const keyAt = (x: number, y: number) => {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  const link = el?.closest<HTMLElement>(".note-link, .open-button");
  if (link) return `link:${link.dataset.target ?? link.dataset.focusKey ?? ""}`;
  return el?.closest<HTMLElement>("[data-focus-key]")?.dataset.focusKey ?? null;
};

/** What can't be clicked where it has just come under the resting pointer: Approve, and what opens a link. */
const settles = (key: string | null) => key !== null && (key.startsWith("approve:") || key.startsWith("link:"));

/** The pause for the open task's Approve, links and open buttons: after any change in the detail pane, one newly under the resting pointer can't be clicked there for SETTLE_MS. */
export function installWaiting(shell: Shell): void {
  const pane = shell.parts.detail;
  /** Where the pointer last was over the pane, and what was under it then. */
  const pointer = { x: 0, y: 0, over: false, under: null as string | null };
  let settling: { until: number; x: number; y: number } | null = null;
  const near = (x: number, y: number) => settling !== null && Math.abs(x - settling.x) <= 4 && Math.abs(y - settling.y) <= 4;
  /**
   * Where the pointer clicked the open task's Looks good or Reopen: whatever
   * comes under it there next (Bring back, Mark done, Start's list) can't be
   * clicked for SETTLE_MS, so a double click does the one thing (reviewer, R-1).
   * Until the pointer moves away.
   */
  let pressed: { x: number; y: number } | null = null;
  const onPressed = (x: number, y: number) => pressed !== null && Math.abs(x - pressed.x) <= 4 && Math.abs(y - pressed.y) <= 4;

  pane.addEventListener("pointermove", (event) => {
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.over = true;
    pointer.under = keyAt(pointer.x, pointer.y);
    if (!near(event.clientX, event.clientY)) settling = null;
    if (!onPressed(event.clientX, event.clientY)) pressed = null;
  });
  pane.addEventListener("pointerleave", () => {
    pointer.over = false;
    settling = null;
    pressed = null;
  });
  // The person's own scrolling moves the pane under the pointer: what is there then is what they see.
  pane.addEventListener(
    "scroll",
    () => {
      if (pointer.over) pointer.under = keyAt(pointer.x, pointer.y);
    },
    { passive: true },
  );
  // The pane is drawn again on every change in the store, and when another task opens.
  new MutationObserver(() => {
    if (!pointer.over) return;
    const now = keyAt(pointer.x, pointer.y);
    const after = pressed !== null && onPressed(pointer.x, pointer.y) && now !== null;
    if (now !== pointer.under && (settles(now) || after)) settling = { until: performance.now() + SETTLE_MS, x: pointer.x, y: pointer.y };
    pointer.under = now;
  }).observe(pane, { childList: true, subtree: true, characterData: true });
  /** Whether a pointer press at this spot comes too soon after what is there came under the resting pointer. */
  const tooSoon = (event: MouseEvent) => settling !== null && event.detail !== 0 && near(event.clientX, event.clientY) && performance.now() < settling.until;
  pane.addEventListener(
    "click",
    (event) => {
      // Keys (Return or Space on Approve) aren't the pointer: they stay with what they were on.
      if (tooSoon(event)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.detail === 0) return;
      const key = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-focus-key]")?.dataset.focusKey;
      if (key === "looks-good" || key === "reopen") pressed = { x: event.clientX, y: event.clientY };
    },
    { capture: true },
  );
  // Nor does its press open Start's list of agents, which opens as the button goes down.
  pane.addEventListener(
    "mousedown",
    (event) => {
      if (!tooSoon(event)) return;
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true },
  );
}

/** The box under a waiting task's title and notes: where it came from, and Approve. That it waits is said under the row of actions. */
export function waitingBox(shell: Shell, detail: Detail, now: Date): HTMLElement {
  const { task, madeIn } = detail;
  const { origin } = task;
  const box = make("div", "facts-waiting");

  // Who made it, in what kind of run, and when.
  const made = make("p", "waiting-made");
  // In plain words: no session's or task's number, which the person sees nowhere else (Batch 25, F-26).
  if (madeIn !== null) {
    const { session } = madeIn;
    made.append(`${agentName(session.agent)} made it in ${runWords(session)}, `);
  } else if (origin.kind === "started session") {
    // Its session's record is older than the window looks: what the task itself says.
    made.append(`${byName(origin)} made it in ${runWords({ handoff: false, attended: origin.attended === true })}, `);
  } else {
    made.append(`Made by ${byWords(origin)}, `);
  }
  made.append(when(task.createdAt, now), ".");
  box.append(made);

  // The task that run was started for: what it was working on.
  const startedFor = madeIn?.startedFor ?? null;
  if (madeIn !== null && startedFor !== null) {
    // Its title may be the run's own words: set apart, never part of the app's sentence (W-5).
    // One line whatever its length, so the run can't move Approve by changing it (R-1): the whole title is in the tooltip.
    const was = make("p", "waiting-for waiting-quote", `${agentName(madeIn.session.agent)} was working on `);
    was.append(make("span", "quoted", startedFor.title));
    was.title = startedFor.title;
    box.append(was);
  } else if (origin.kind === "app" && task.repeat !== null) {
    // The next one of a repeating task (the store makes it wait when a run nobody watched made or changed the last one).
    box.append(make("p", "waiting-for", REPEATS_UNWATCHED));
  }

  // Approve, under the whole title and notes, for this task only. Not on a
  // dropped or finished one: bring it back first.
  if (task.status === "open" || task.status === "in_progress") {
    // The one thing to do here: the main button (F-17).
    const yes = ownButton("Approve", "primary waiting-approve", `approve:${task.id}`, () => approve(shell, task.id, task.title));
    yes.title = APPROVE_TIP;
    const actions = make("div", "waiting-actions");
    actions.append(yes);
    box.append(actions);
  }
  return box;
}

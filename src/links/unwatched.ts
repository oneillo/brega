// Links off on a task a run nobody watched changed (Batch 11, item 4: F12).
// Such a run can rewrite the task it was started for, its title and notes
// included, and the links in those notes would show and open at once. So a
// task it changed has its links off until the person edits it in the window or
// reopens it: a change of theirs, or their Reopen or Bring back, after the run's
// last change.
//
// Worked out from the trail each time, so it holds after a restart, and the
// same rule decides in the main process (the details, and every click:
// src/main/links.ts) and in the window (src/renderer/links/). The line above
// Start (src/renderer/start/) keys on the same lines, a change by a session
// nobody watched, but stays after their edit: the run's words may still be in
// what the next agent reads. It also counts a change by a session the person
// started with the mark, which leaves links on (B36-S6: only the fence).
//
// - A run that only wrote on the trail changed no words a link comes from,
//   so it leaves them on.
// - A change at the command line isn't the person's edit in the window: an agent in
//   a session of their own can run the command line too.
// - A run can't change a task that waits for the person's OK, so approving never
//   follows such a change. A waiting task's links are off anyway.
import type { TrailEntry } from "../store/types.ts";

type Line = Pick<TrailEntry, "by" | "kind">;

const byRunNobodyWatched = (line: Line) => line.by.kind === "started session" && line.by.attended === false;
const hisInTheWindow = (line: Line) => line.by.kind === "you" && line.by.via === "window";

/** Whether a run nobody watched changed the task since the person last edited it in the window or reopened it. `trail` oldest first, as the store keeps it. */
export function changedByRunSinceYou(trail: readonly Line[]): boolean {
  for (let i = trail.length - 1; i >= 0; i--) {
    const line = trail[i]!;
    if (line.kind === "changed" && byRunNobodyWatched(line)) return true;
    if ((line.kind === "changed" || line.kind === "restored") && hisInTheWindow(line)) return false;
  }
  return false;
}

/** Where the buttons go, when the line above Start already says a run nobody watched changed the task. */
export const LINKS_OFF = "Links are off until you edit this task.";
/** Where the buttons go on any other such task (done, say), and the answer to a click: why, then how. */
export const LINKS_OFF_WHY = "A run nobody watched changed this task. Links are off until you edit it.";

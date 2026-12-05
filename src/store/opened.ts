// Which tasks you have opened in the window (Batch 29): a task an agent added
// keeps its "New" mark until you open it, across restarts.
//
// This is the window's door, kept off the Store interface like review.ts and
// approve.ts: only the window imports it. Nothing the command line or the
// connector loads can reach this file (tests/b29-new-kept.test.ts walks
// their imports to prove it), so no agent can hide the mark from you. No
// other file writes the opened table (the same test checks).
//
// Opening is not a change to the task: no trail line, and the task's row is
// left as it is. Only a task an agent made is written down, since only those
// can be New, and only once. It opens its own short connection to the
// store's file, as review.ts does.

import { immediate, openDatabase, readTask, waitingTurn } from "./db.ts";
import type { Store } from "./index.ts";
import { StoreError, type Actor, type Task, type TaskId } from "./types.ts";

/** Whether an agent made the task: only those can be New. */
export const agentMade = (task: Pick<Task, "origin">) => task.origin.kind === "own session" || task.origin.kind === "started session";

/**
 * Writes down that you opened this task in the window. Only you, in the
 * window, may. True when it was written now; false when it already was, or
 * the task is one an agent didn't make. A task that isn't there is
 * "not_found". One short write that waits its turn, and only when needed.
 */
export function markOpened(store: Store, actor: Actor, id: TaskId): boolean {
  if (!(actor.kind === "you" && actor.via === "window")) {
    throw new StoreError("not_allowed", "Only you open a task, in the window.");
  }
  const db = openDatabase(store.file);
  try {
    const needed = () => agentMade(readTask(db, id)) && db.prepare("SELECT 1 FROM opened WHERE task_id = ?").get(id) === undefined;
    if (!waitingTurn(needed)) return false;
    return immediate(db, () => {
      // Read again under the lock: another window may have written it meanwhile.
      if (!needed()) return false;
      db.prepare("INSERT INTO opened (task_id) VALUES (?)").run(id);
      return true;
    });
  } finally {
    db.close();
  }
}

/** Which of these tasks you have opened in the window. Only reads. */
export function openedAmong(store: Store, ids: readonly TaskId[]): Set<TaskId> {
  if (ids.length === 0) return new Set();
  const db = openDatabase(store.file);
  try {
    const rows = waitingTurn(() =>
      db.prepare("SELECT task_id FROM opened WHERE task_id IN (SELECT value FROM json_each(?))").all(JSON.stringify(ids)),
    ) as { task_id: number }[];
    return new Set(rows.map((r) => r.task_id));
  } finally {
    db.close();
  }
}

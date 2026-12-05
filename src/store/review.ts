// Saying you have looked at what agents finished (spec: Review, "Finished
// by agents": "Looks good" and "Clear all").
//
// This is its own door, kept off the Store interface like approving: only
// the window imports it. Nothing the command line or the connector loads can
// reach this file (tests/store-doors.test.ts walks their imports to prove
// it), and no other file clears the mark, except bringing the task back
// (restoreTask), which makes it open again (the same test checks). It opens
// its own short connection to the store's file.
//
// Looking adds no trail line: it changes nothing about the task. Command-Z
// in the window takes it back (Batch 10, F-2): markForReviewAgain puts the
// mark back, here too, on the tasks still exactly as looking left them.

import { lookingRefusal } from "./access.ts";
import { checkAccess, immediate, openDatabase, readTask, TASK_SELECT, taskFromRow } from "./db.ts";
import { inReview } from "./groups.ts";
import type { Store } from "./index.ts";
import { StoreError, type Actor, type Day, type Looked, type Task, type TaskId } from "./types.ts";

export const lookedOf = (task: Task): Looked => ({ id: task.id, updatedAt: task.updatedAt });

/**
 * Clear one task's mark: you have looked at what the agent did. Only
 * you in the window may (access.ts); anyone else gets StoreError
 * "not_allowed". A task that isn't marked is "invalid".
 */
export function markLooked(store: Store, actor: Actor, id: TaskId): Task {
  const db = openDatabase(store.file);
  try {
    return immediate(db, () => {
      const task = readTask(db, id);
      checkAccess(actor, "mark_looked", task);
      if (!task.toReview) throw new StoreError("invalid", `${task.ref} isn't waiting for you to look at it.`);
      db.prepare("UPDATE tasks SET to_review = 0 WHERE id = ?").run(task.id);
      return readTask(db, task.id);
    });
  } finally {
    db.close();
  }
}

/**
 * "Clear all". With `shown`, the tasks Review showed on `day` (the window
 * sends the rows it drew): their marks are cleared, and so is every mark too
 * old to show in Review that day, so none is left set for good. A task an
 * agent finished after Review was drawn keeps its mark (make-better M-11).
 * Without `shown`, every mark is cleared. Says which tasks it cleared, the
 * ones too old to show in Review among them: `shown` is how many of those
 * Review showed were (all of them, without `shown`). Only you in the window
 * may.
 */
export function clearAllLooked(store: Store, actor: Actor, shown?: { ids: readonly TaskId[]; day: Day }): { shown: number; looked: Looked[] } {
  const why = lookingRefusal(actor);
  if (why !== null) throw new StoreError("not_allowed", why);
  const db = openDatabase(store.file);
  try {
    return immediate(db, () => {
      const ids = shown === undefined ? null : new Set(shown.ids);
      const clear = db.prepare("UPDATE tasks SET to_review = 0 WHERE id = ?");
      const looked: Looked[] = [];
      let count = 0;
      for (const task of db.prepare(`${TASK_SELECT} WHERE t.to_review = 1`).all().map(taskFromRow)) {
        if (ids === null || ids.has(task.id)) count++;
        else if (inReview(task, shown!.day)) continue;
        clear.run(task.id);
        looked.push(lookedOf(task));
      }
      return { shown: count, looked };
    });
  } finally {
    db.close();
  }
}

/**
 * Command-Z after Looks good or Clear all (Batch 10, F-2): the mark goes
 * back on each task that is still finished or dropped, unmarked, and changed
 * in no way since its mark was cleared (the same updatedAt: no change, no
 * trail line). The rest are left as they are. Gives the tasks put back. Only
 * you in the window may, as only you may clear it.
 */
export function markForReviewAgain(store: Store, actor: Actor, looked: readonly Looked[]): Task[] {
  const why = lookingRefusal(actor);
  if (why !== null) throw new StoreError("not_allowed", why);
  const db = openDatabase(store.file);
  try {
    return immediate(db, () => {
      const mark = db.prepare("UPDATE tasks SET to_review = 1 WHERE id = ? AND to_review = 0 AND status IN ('done', 'dropped') AND updated_at = ?");
      const back: Task[] = [];
      for (const { id, updatedAt } of looked) {
        if (Number(mark.run(id, updatedAt).changes) === 1) back.push(readTask(db, id));
      }
      return back;
    });
  } finally {
    db.close();
  }
}

// Reaching past the store into the database file, as a bug, an older file or
// another program might, to show the command line copes with what it finds.

import { DatabaseSync } from "node:sqlite";

/**
 * Put a hand-off start time on a task straight in the file, as a bug or
 * another program might, without the store's checks. Used to show that a
 * task waiting for your OK is never listed as due, whatever the data says.
 */
export function setHandoffTimeBehindTheStore(file: string, taskId: number, at: Date): void {
  const db = new DatabaseSync(file, { timeout: 10_000 });
  try {
    const changed = db.prepare("UPDATE tasks SET handoff_at = ? WHERE id = ?").run(at.toISOString(), taskId);
    if (changed.changes !== 1) throw new Error(`No task ${taskId} in ${file}`);
  } finally {
    db.close();
  }
}

/** Put a title on a task straight in the file, control characters and all, as an older file might hold. */
export function setTitleBehindTheStore(file: string, taskId: number, title: string): void {
  const db = new DatabaseSync(file, { timeout: 10_000 });
  try {
    const changed = db.prepare("UPDATE tasks SET title = ? WHERE id = ?").run(title, taskId);
    if (changed.changes !== 1) throw new Error(`No task ${taskId} in ${file}`);
  } finally {
    db.close();
  }
}

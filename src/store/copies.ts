// The daily copy of the file (spec: "Where your tasks live"). SQLite writes
// a clean, whole copy while others keep using the file (VACUUM INTO), under
// a temporary name that is renamed only once it is complete. Then the oldest
// copies past the newest 14 are removed (a copy named for a later day is left
// alone until that day). Only files named like copies are ever touched: the
// copy before an update (db.ts) is not one of the 14, and is never removed.

import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileVersion, movedWords, sealedVersion, waitingTurn, writeCopy } from "./db.ts";
import { localDay } from "./inputs.ts";
import { StoreError } from "./types.ts";

export const DEFAULT_KEEP = 14;

/** A finished copy: tasks-2026-11-12.db. */
const COPY = /^tasks-\d{4}-\d{2}-\d{2}\.db$/;
/**
 * A copy still being written (or left by a program that was stopped half
 * way): tasks-2026-11-12.db.4242.partial, or the copy before an update's
 * (db.ts, BEFORE_UPDATE_COPY): tasks-before-update.db.4242.partial.
 */
const PARTIAL = /^tasks-(\d{4}-\d{2}-\d{2}|before-update)\.db\.\d+\.partial$/;
/** A partial copy older than this was left behind, and is removed. */
const PARTIAL_LEFT_MS = 60 * 60 * 1000;

export function makeDailyCopy(db: DatabaseSync, today: Date, folder: string, keep = DEFAULT_KEEP): string | null {
  if (!Number.isInteger(keep) || keep < 1) throw new StoreError("invalid", "Keep at least one copy.");
  // A file left behind when the tasks moved gets no more copies: its folder is never written again (Batch 19).
  if (sealedVersion(waitingTurn(() => fileVersion(db)))) throw new StoreError("newer_file", movedWords());
  const target = join(folder, `tasks-${localDay(today)}.db`);
  const made = !existsSync(target) && writeCopy(db, target) ? target : null;
  prune(folder, keep, basename(target));
  return made;
}

/**
 * The finished copies among `names` that are ranked, oldest first: those
 * named `today` (a copy's name, tasks-2026-11-12.db) or earlier. Pruning
 * keeps the newest of these, and doctor names the newest (B23-6).
 */
export function rankedCopies(names: string[], today: string): string[] {
  return names.filter((name) => COPY.test(name) && name <= today).sort();
}

/**
 * Keeps the newest `keep` copies by name (the name is the day) and removes
 * partial copies left behind. Only copies named today or earlier are ranked:
 * one named for a later day (the clock was wrong when it was made) is left
 * alone until its day has passed, so it never takes a real copy's place, and
 * a clock wrong into the past removes no real copy (B23-6).
 */
function prune(folder: string, keep: number, today: string): void {
  const names = readdirSync(folder);
  const copies = rankedCopies(names, today);
  for (const old of copies.slice(0, Math.max(0, copies.length - keep))) rmSync(join(folder, old), { force: true });
  for (const name of names.filter((n) => PARTIAL.test(n))) {
    const path = join(folder, name);
    try {
      if (Date.now() - statSync(path).mtimeMs > PARTIAL_LEFT_MS) rmSync(path, { force: true });
    } catch {
      // Gone already: another program finished or cleared it.
    }
  }
}

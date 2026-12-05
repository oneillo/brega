// Shared set-up for the "tasks" attacker's tests (planted text in a task, and
// every way around the four Safety rules). Nothing here touches your real
// tasks: every store is in a throwaway folder (helpers/store-setup.ts), and no
// test starts a real Rex pane or a real Claude.
//
// The story these tests attack is the spec's own: you hand a task to an agent,
// the heartbeat starts it as a hand-off nobody watches, and that run adds or
// rewrites tasks. We play the attacker: the run, and the text it writes.

import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import { HANDOFF_STARTER } from "../src/launch/handoffs.ts";
import { type Actor, type SessionRecord, type Store, type Task } from "../src/store/index.ts";
import { asSession, scratchStore, window } from "./helpers/store-setup.ts";

export { asSession, window };

/** The data folder's database file, so a test can tamper with it as plain SQL would. */
export const dbFile = (folder: string) => `${folder}/tasks.db`;

export interface Unwatched {
  store: Store;
  folder: string;
  /** Your task, handed to the agent: T-1. */
  seed: Task;
  /** The hand-off session the heartbeat started, which nobody watched: S-1. */
  session: SessionRecord;
  /** That session's Actor, as the connector works it out from its token. */
  actor: Actor;
}

/**
 * A hand-off the heartbeat started that nobody watched, on a fresh store.
 * `seedTitle`/`seedNotes` are the task you handed over; the returned actor is
 * the unwatched run, ready to add or rewrite tasks as the attacker.
 */
export function unwatchedRun(t: TestContext, seedTitle = "Sort the inbox", seedNotes = ""): Unwatched {
  const { store, folder } = scratchStore(t);
  const seed = store.addTask(window, { title: seedTitle, notes: seedNotes });
  store.handOff(window, seed.id, "claude");
  const { session } = store.startSession(HANDOFF_STARTER, seed.id, "claude", { handoff: true });
  return { store, folder, seed, session, actor: asSession(session) };
}

/** Run plain SQL against the file behind the store's back, as a bug or another program might. Returns the error, or null if it went through. */
export function directSql(folder: string, sql: string, params: (string | number | null)[] = []): Error | null {
  const db = new DatabaseSync(dbFile(folder), { timeout: 10_000 });
  try {
    db.prepare(sql).run(...params);
    return null;
  } catch (e) {
    return e as Error;
  } finally {
    db.close();
  }
}

/** One value read straight from the file. */
export function readValue(folder: string, sql: string, params: (string | number | null)[] = []): unknown {
  const db = new DatabaseSync(dbFile(folder), { timeout: 10_000 });
  try {
    const row = db.prepare(sql).get(...params) as Record<string, unknown> | undefined;
    return row ? Object.values(row)[0] : undefined;
  } finally {
    db.close();
  }
}

/** A line of the first message that reads like one of the app's own trail entries ("- 2026-11-12 09:03, the person: ..."). */
export const TRAIL_LINE = /^- \d{4}-\d{2}-\d{2} \d{2}:\d{2}, .+?: /;

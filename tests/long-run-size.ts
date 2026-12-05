// A big store, as years of use would leave it, for the long run's size
// checks (roadmap Batch 6, item 3): many tasks, most of them long done, a
// handful open on every day of the coming weeks, some with agents, and one
// task an agent has written a long trail on. Built through the store, as the
// app would build it: the old tasks over the two years before today, the
// open ones on the real clock, since the window they are opened in has no
// other.

import "./long-run-clock.ts";
import { existsSync, statSync } from "node:fs";
import { databaseFile, openStore, type Actor, type Store, type TaskId } from "../src/store/index.ts";
import { addDays, today as todayOf } from "../src/store/groups.ts";

const YOU: Actor = { kind: "you", via: "window" };
const OWN: Actor = { kind: "own session", via: "connector" };
const AGENTS = ["writer", "trainer", "money-helper"];
const DAY = 24 * 3_600_000;

export interface BigStore {
  /** The task with the long trail: open, due today, at the top of Mine. */
  longTrail: TaskId;
  /** Its trail's length, its first line ("Made this task.") included. */
  trailLines: number;
  tasks: number;
  open: number;
  /** Hand-offs due now. */
  due: number;
  buildMs: number;
}

export interface BigStoreOptions {
  tasks: number;
  /** How many of them are still open; the rest are done or dropped. */
  open: number;
  /** Lines an agent writes on the one long trail. */
  trailLines: number;
  /** Characters in each of those lines. */
  lineLength?: number;
  /** Hand-offs left due now. */
  due?: number;
  /** Characters in each due hand-off's title: the longest a title can be (500) gives the longest lines. */
  dueTitleLength?: number;
}

/** What an agent writes, in a line of about `length` characters. */
function lineOf(i: number, length: number): string {
  const words = `Step ${i + 1}: read the next part of the notes, checked it against what was there, and wrote down what changed and why. `;
  return words.repeat(Math.ceil(length / words.length)).slice(0, length).trim();
}

/** Build the store in `folder`'s tasks file (a throwaway data folder). */
export function buildBigStore(folder: string, options: BigStoreOptions): BigStore {
  const began = performance.now();
  const finished = options.tasks - options.open - 1 - (options.due ?? 0);
  // Two years ago, stepping to yesterday for the old tasks; then the real time.
  const start = Date.now() - 2 * 365 * DAY;
  let fixed: number | null = start;
  const store: Store = openStore(databaseFile(folder), { now: () => new Date(fixed ?? Date.now()) });
  try {
    for (let i = 0; i < finished; i++) {
      fixed = start + Math.floor((i / finished) * (2 * 365 - 1) * DAY);
      const today = todayOf(new Date(fixed));
      const task = store.addTask(i % 7 === 0 ? OWN : YOU, {
        title: `Old task ${i + 1}: ${["call", "email", "buy", "fix", "read", "plan"][i % 6]} ${["the bank", "the dentist", "a gift", "the gutters"][i % 4]}`,
        notes: i % 3 === 0 ? "Notes on what to do, who to ask, and where the papers are. ".repeat(3) : "",
        due: addDays(today, -(i % 5)),
      });
      if (i % 9 === 0) store.dropTask(YOU, task.id);
      else store.finishTask(i % 5 === 0 ? OWN : YOU, task.id, i % 5 === 0 ? "Done, and it's written up in the notes." : undefined);
    }
    fixed = null;
    const today = todayOf(new Date());
    for (let i = 0; i < options.open; i++) {
      const r = i % 10;
      const days = r < 3 ? {} : r < 5 ? { due: addDays(today, -(i % 4) - 1) } : r < 6 ? { due: today } : r < 7 ? { deferUntil: addDays(today, 1 + (i % 20)) } : { due: addDays(today, 1 + (i % 60)) };
      store.addTask(YOU, { title: `Open task ${i + 1}`, notes: i % 4 === 0 ? "What it needs." : "", ...days, who: i % 6 === 0 ? AGENTS[i % 3]! : null });
    }
    for (let i = 0; i < (options.due ?? 0); i++) {
      const title = `Hand-off ${i + 1}: draft the next part of the report, `.repeat(20).slice(0, options.dueTitleLength ?? 50).trim();
      const task = store.addTask(YOU, { title, notes: "Do this and say what you did." });
      store.handOff(YOU, task.id, AGENTS[i % 3]!, new Date(Date.now() - 60_000));
    }
    const long = store.addTask(YOU, { title: "The task with the long trail", notes: "An agent has been working through this for months.", due: today });
    for (let i = 0; i < options.trailLines; i++) store.addTrailLine(OWN, long.id, lineOf(i, options.lineLength ?? 300));
    return {
      longTrail: long.id,
      trailLines: options.trailLines + 1,
      tasks: options.tasks,
      open: options.open + 1 + (options.due ?? 0),
      due: options.due ?? 0,
      buildMs: Math.round(performance.now() - began),
    };
  } finally {
    store.close();
  }
}

/** The tasks file's size on disk, its write-ahead log included. */
export function fileBytes(folder: string): number {
  const file = databaseFile(folder);
  const size = (path: string) => (existsSync(path) ? statSync(path).size : 0);
  return size(file) + size(`${file}-wal`);
}

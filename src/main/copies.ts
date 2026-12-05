// The daily copy of the tasks file (spec: "Where your tasks live", T9).
// While the app runs, it makes the day's copy when it starts and again once
// the day changes, and the store keeps the newest 14 (src/store/copies.ts).
// A copy that fails is logged, once a day, and tried again a minute later:
// it never stops the app or the window. `tasks doctor` says when the last
// copy was made.
//
// No Electron here, so the tests run it with a clock of their own.
import { today } from "../store/groups.ts";
import type { Day, Store } from "../store/index.ts";

/** How often the app looks whether the day has changed. */
export const COPY_CHECK_MS = 60_000;

export interface DailyCopies {
  /** Make the day's copy now if it isn't made yet. Never throws. */
  check(): void;
  /** Stop looking. */
  stop(): void;
}

export interface CopyOptions {
  /** The clock. Default: the real time. The store's own clock names the copy. */
  clock?: () => Date;
  /** How often to look. Default COPY_CHECK_MS. */
  everyMs?: number;
  /** Where a failure is said. Default: the app's log (stderr). */
  log?: (line: string) => void;
}

/** The cause in a few plain words. */
function reason(error: unknown): string {
  const e = (error ?? {}) as { errstr?: unknown; message?: unknown };
  if (typeof e.errstr === "string" && e.errstr) return e.errstr;
  const message = typeof e.message === "string" ? e.message : String(error);
  return message.split("\n")[0]!.replace(/\.$/, "") || "an unknown error";
}

/** Make the day's copy now, and each new day while the app runs. */
export function keepDailyCopies(store: Pick<Store, "makeDailyCopy">, options: CopyOptions = {}): DailyCopies {
  const clock = options.clock ?? (() => new Date());
  const log = options.log ?? ((line: string) => console.error(line));
  /** The day whose copy is there. */
  let copied: Day | null = null;
  /** The day a failure was last logged, so a failing copy is logged once a day, not every minute. */
  let logged: Day | null = null;

  const check = () => {
    let day: Day;
    try {
      day = today(clock());
      if (day === copied) return;
      store.makeDailyCopy();
      copied = day;
    } catch (error) {
      day = today(clock());
      if (logged === day) return;
      logged = day;
      log(`Couldn't make today's copy of your tasks (${reason(error)}). Trying again in a minute.`);
    }
  };

  check();
  const timer = setInterval(check, options.everyMs ?? COPY_CHECK_MS);
  // A timer of its own doesn't keep a program open.
  timer.unref?.();
  return { check, stop: () => clearInterval(timer) };
}

// A store in a throwaway folder, with a clock the test moves by hand, and
// the callers the store tells apart. Closed and removed after the test.

import { join } from "node:path";
import type { TestContext } from "node:test";
import { openStore, type Actor, type OpenOptions, type SessionRecord, type Store } from "../../src/store/index.ts";
import { scratchFolder } from "./scratch.ts";

export interface FakeClock {
  (): Date;
  set(date: Date): void;
  advance(ms: number): void;
}

/** A clock that stands still until the test moves it. */
export function fakeClock(start = new Date(2026, 10, 12, 9, 0)): FakeClock {
  let now = new Date(start);
  const clock = (() => new Date(now)) as FakeClock;
  clock.set = (date) => void (now = new Date(date));
  clock.advance = (ms) => void (now = new Date(now.getTime() + ms));
  return clock;
}

export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;

/** A fresh store in a throwaway folder. */
export function scratchStore(t: TestContext, options: OpenOptions & { clock?: FakeClock } = {}) {
  const folder = scratchFolder(t);
  const clock = options.clock ?? fakeClock();
  const store: Store = openStore(join(folder, "tasks.db"), { now: clock, ...options });
  t.after(() => store.close());
  return { store, clock, folder };
}

export const window: Actor = { kind: "you", via: "window" };
export const cli: Actor = { kind: "you", via: "command line" };
export const ownSession: Actor = { kind: "own session", via: "connector" };
export const app = (why = "the next repeat"): Actor => ({ kind: "app", why });

/** The Actor the connector works out for a session the store started. */
export const asSession = (session: SessionRecord, via: "connector" | "command line" = "connector"): Actor => ({
  kind: "started session",
  via,
  session,
});

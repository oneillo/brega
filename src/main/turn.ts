// The window's writes wait their turn for the tasks file without freezing
// the app (Batch 10, F-37).
//
// The store waits for a busy file by sleeping in the program that calls it,
// up to 10 seconds. In the app's main process that froze everything: the
// window couldn't draw, say it was waiting, or take a click. So before each
// of the window's writes, the main process looks whether another program
// (an agent's connector, the tasks command) is writing to the file, with a
// look that never waits; while one is, it looks again every moment, and the
// app goes on meanwhile. Once the file is free, the write runs as before (the
// store's own wait still covers a write that slips in between). The window
// says it is waiting after about a second (src/renderer/shell/shell.ts).
//
// The window's writes go one at a time, in the order they came, so a later
// change never lands before an earlier one that was waiting. A write that
// can't get its turn in 10 seconds isn't made: the window is told so in plain
// words (src/window/words.ts).
//
// The look opens its own connection to the file, which writes nothing: it
// takes the write lock and lets it go at once.
//
// Start waits for the window's writes sent before it, without a place in
// the line, so an agent never gets the task as it was before the person's edit. And
// the app quits only once the line is empty, each write still bounded by
// its give-up, so the title, notes or day saved as the window closes isn't
// lost when the file is busy at that moment (Batch 10 review, R-3 and R-4).
import { DatabaseSync } from "node:sqlite";
import { DEFAULT_BUSY_TIMEOUT_MS, isBusy } from "../store/db.ts";
import { testSetting } from "../test-settings.ts";
import { underTest } from "../under-test.ts";

export interface Turns {
  /** Run `write` once the file is free and the window's earlier writes are done; or, if it stays busy too long, give `busy()` and write nothing. */
  inTurn<W, B>(write: () => W, busy: () => B): Promise<W | B>;
  /** Wait for the writes already in the line, then until the file is free, without a place in the line: false if it stayed busy too long. */
  free(): Promise<boolean>;
  /** Whether a write is in the line. */
  writing(): boolean;
  /** Once the line is empty: every write in it made, or given up on. */
  settled(): Promise<void>;
  close(): void;
}

/**
 * Under the test runner only: a shorter wait for the busy file, so a test of
 * what happens when it runs out doesn't wait 10 seconds. The installed app
 * takes no setting.
 */
export function giveUpUnderTest(env: NodeJS.ProcessEnv = process.env): number | undefined {
  if (!underTest(env)) return undefined;
  const ms = Number(testSetting(env, "giveUpMs"));
  return Number.isFinite(ms) && ms > 0 ? ms : undefined;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function windowTurns(file: string, options: { giveUpMs?: number; stepMs?: number } = {}): Turns {
  const giveUpMs = options.giveUpMs ?? DEFAULT_BUSY_TIMEOUT_MS;
  const stepMs = options.stepMs ?? 100;
  let look: DatabaseSync | null = null;

  /** Whether no other program is writing to the file now. Anything but "busy" is left for the store to say. */
  const isFree = (): boolean => {
    try {
      look ??= new DatabaseSync(file, { timeout: 0 });
      look.exec("BEGIN IMMEDIATE");
      look.exec("ROLLBACK");
      return true;
    } catch (e) {
      // Never left holding the lock: closing the look lets go of it.
      if (look?.isTransaction) {
        look.close();
        look = null;
      }
      return !isBusy(e);
    }
  };

  const freeBy = async (giveUp: number): Promise<boolean> => {
    while (!isFree()) {
      if (Date.now() >= giveUp) return false;
      await pause(stepMs);
    }
    return true;
  };

  let line: Promise<unknown> = Promise.resolve();
  let inLine = 0;
  return {
    inTurn(write, busy) {
      const giveUp = Date.now() + giveUpMs;
      const run = line.then(async () => ((await freeBy(giveUp)) ? write() : busy()));
      inLine += 1;
      line = run.then(
        () => void (inLine -= 1),
        () => void (inLine -= 1),
      );
      return run;
    },
    async free() {
      const giveUp = Date.now() + giveUpMs;
      await line;
      return freeBy(giveUp);
    },
    writing: () => inLine > 0,
    async settled() {
      while (inLine > 0) await line;
    },
    close() {
      look?.close();
      look = null;
    },
  };
}

// The start file: how a session's token reaches the program in its Rex pane
// without being in Rex's command line or in any file that lasts.
//
// The launcher writes it, readable by your user only, in the data
// folder's "starts" folder, and gives Rex only its path. The pane's program
// reads it and removes it at once, before it starts anything. A file nobody
// took (its pane never started) is removed by the launcher when it gives up
// waiting, and any left over (the app was closed mid-start) are removed
// after a few minutes by the next start or check.

import { randomBytes } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** How the pane's program watches its session (pane.ts). */
export interface SessionTimes {
  /** How often it looks at its task in the store. */
  checkMs: number;
  /** How long a session nobody watches stays open once its record has ended, so its end can be read on the phone. */
  graceMs: number;
  /** The longest a hand-off session runs. Past it, claude is stopped and the task goes back as unfinished. */
  limitMs: number;
}

/** The times every session keeps. Only tests start sessions with others (LaunchSetup.sessionTimes). */
export const SESSION_TIMES: SessionTimes = {
  checkMs: 2_000,
  graceMs: 10 * 60_000,
  limitMs: 2 * 60 * 60_000,
};

/** A span of time in plain words: "2 hours", "10 minutes", "3 seconds". */
export function span(ms: number): string {
  const [n, unit] = ms % 3_600_000 === 0 ? [ms / 3_600_000, "hour"] : ms % 60_000 === 0 ? [ms / 60_000, "minute"] : [Math.max(1, Math.round(ms / 1000)), "second"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/** What the pane's program needs to start the session. */
export interface StartFile {
  /** The session's record. */
  session: number;
  /** Its token: goes in claude's environment only. */
  token: string;
  /** The data folder: the session's store, and in a test the one claude is told of. */
  dataFolder: string;
  /** The claude command, and its arguments (no token among them). */
  claude: string;
  args: string[];
  /** Tests only: other times than SESSION_TIMES. */
  times?: Partial<SessionTimes>;
}

/** A start file left over longer than this is removed. */
export const LEFTOVER_MS = 5 * 60_000;
/** A start file is small: anything bigger isn't one. */
const MOST_BYTES = 1024 * 1024;

export const startsFolder = (dataFolder: string) => join(dataFolder, "starts");

/** Write a start file. Gives its path. */
export function writeStartFile(start: StartFile): string {
  const folder = startsFolder(start.dataFolder);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  chmodSync(folder, 0o700);
  const file = join(folder, `${randomBytes(16).toString("hex")}.json`);
  writeFileSync(file, JSON.stringify(start), { mode: 0o600, flag: "wx" });
  return file;
}

/** A start file that can't be used. Its message is one plain line. */
export class StartFileError extends Error {}

/**
 * Read a start file and remove it at once, whatever is in it. Refused: a
 * path outside a "starts" folder, anything but a plain file of this user's
 * that only this user can read, and a file that doesn't hold a start.
 */
export function takeStartFile(path: string): StartFile {
  if (typeof path !== "string" || !path.endsWith(".json") || basename(dirname(path)) !== "starts") {
    throw new StartFileError("This isn't a start file.");
  }
  let info;
  try {
    info = lstatSync(path);
  } catch {
    throw new StartFileError("The start file is gone: it was used already, or it was left too long.");
  }
  const ours = info.isFile() && (typeof process.getuid !== "function" || info.uid === process.getuid());
  const bad = !ours ? "This isn't a start file of this user's." : (info.mode & 0o077) !== 0 ? "Others could read the start file, so it wasn't used." : info.size > MOST_BYTES ? "This isn't a start file." : null;
  if (bad) {
    if (ours) rmSync(path, { force: true });
    throw new StartFileError(bad);
  }
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new StartFileError("The start file couldn't be read.");
  } finally {
    rmSync(path, { force: true });
  }
  let start: any;
  try {
    start = JSON.parse(text);
  } catch {
    throw new StartFileError("The start file couldn't be read.");
  }
  const ok =
    start &&
    Number.isSafeInteger(start.session) &&
    typeof start.token === "string" &&
    start.token !== "" &&
    typeof start.dataFolder === "string" &&
    typeof start.claude === "string" &&
    Array.isArray(start.args) &&
    start.args.every((a: unknown) => typeof a === "string") &&
    (start.times === undefined || timesOk(start.times));
  if (!ok) throw new StartFileError("The start file doesn't hold a start.");
  const taken: StartFile = { session: start.session, token: start.token, dataFolder: start.dataFolder, claude: start.claude, args: start.args };
  if (start.times !== undefined) taken.times = start.times;
  return taken;
}

/** Times a start file may carry: only SessionTimes' own, each a whole number of milliseconds above 0. */
function timesOk(times: unknown): boolean {
  if (typeof times !== "object" || times === null || Array.isArray(times)) return false;
  return Object.entries(times).every(([name, ms]) => name in SESSION_TIMES && Number.isSafeInteger(ms) && (ms as number) > 0);
}

/** Remove start files older than `olderThanMs`. */
export function sweepStartFiles(dataFolder: string, olderThanMs = LEFTOVER_MS, now = Date.now()): void {
  const folder = startsFolder(dataFolder);
  let files: string[];
  try {
    files = readdirSync(folder);
  } catch {
    return;
  }
  for (const file of files) {
    const path = join(folder, file);
    try {
      if (now - lstatSync(path).mtimeMs > olderThanMs) rmSync(path, { force: true });
    } catch {
      // Taken meanwhile.
    }
  }
}

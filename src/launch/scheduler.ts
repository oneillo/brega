// What starts hand-offs on this Mac, and where the heartbeat lives (Batch
// 14, item 3: Brega on a Mac that is not the owner's).
//
// A hand-off starts only when something runs `tasks start-handoffs`
// (src/cli/handoffs.ts) on a schedule. On the owner's Mac that is the
// heartbeat, a scheduler of the owner's own; a stranger may have another, or none.
// Nothing here assumes one:
// - The heartbeat's home is found from its timer: a launchd job in
//   ~/Library/LaunchAgents/<label>.plist, any label, whose program is
//   <home>/app/bin/heartbeat (its spec, "Where things live", and its
//   installer, which writes that file as XML). Else ~/.heartbeat, its
//   default home, if that folder is there. The guard keeps a session nobody
//   watches out of it (guard.ts).
// - A scheduler is known when a heartbeat found by its timer has a job that
//   runs `tasks start-handoffs`: a Markdown file in <home>/jobs/ whose settings,
//   between two --- lines, have a `check:` that runs it and no
//   `enabled: no` (runsHandoffs), or when
//   something other than Brega's own scheduler ran `tasks start-handoffs` in
//   the last 2 hours: each run leaves the time in one small file in the
//   data folder. Or when Brega's own scheduler is on. One rule, in
//   own-scheduler.ts (handoffsStarter), as the Settings row answers it.
// Without any, a hand-off's line in the window says nothing on this Mac
// will start it. A ~/.heartbeat with no timer (one uninstalled, which keeps
// its jobs, or a job file planted there) runs nothing, so its jobs don't
// count (Batch 38 review, B38-S1); the guard still keeps sessions out of it.
//
// Under the test runner the real home folder is never looked in, only a
// made-up one a test sets as HOME, so no test reads the owner's own files.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { isAbsolute, join, normalize } from "node:path";
import { APP_ID, COMMAND } from "../name.ts";
import { dataFolder } from "../store/index.ts";
import { SHIPPED } from "../test-settings.ts";
import { underTest } from "../under-test.ts";

/** The heartbeat's program, from its home, as its timer runs it. */
const PROGRAM = "/app/bin/heartbeat";
/** The heartbeat's home when nothing says otherwise, from the home folder. */
export const DEFAULT_HEARTBEAT = ".heartbeat";
/** The file `tasks start-handoffs` leaves in the data folder: the time it last ran. */
export const HANDOFFS_RAN = "handoffs-ran";
/** How long a run of `tasks start-handoffs` counts as something running it on a schedule. The heartbeat's job runs every 30 minutes. */
export const RAN_LATELY_MS = 2 * 60 * 60_000;

/** Files bigger than this aren't a timer's or a job's, and aren't read. */
const MAX_READ = 256 * 1024;

const real = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return normalize(path);
  }
};

const isFolder = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** The person's own home folder, as the Mac's records have it (not the HOME a test sets). */
function ownHome(): string | null {
  try {
    return userInfo().homedir;
  } catch {
    return null;
  }
}

/**
 * Whether the heartbeat may be looked for in `home`: always, except under
 * the test runner in the person's own home folder.
 */
export function mayLook(home: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!underTest(env)) return true;
  const own = ownHome();
  return own === null ? false : real(home) !== real(own);
}

function readSmall(file: string): Buffer | null {
  try {
    if (statSync(file).size > MAX_READ) return null;
    return readFileSync(file);
  } catch {
    return null;
  }
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

/** XML's escapes, undone: &amp; and the like, and &#38; or &#x26;. */
function unescapeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** What a launchd job runs, from its file as XML: ProgramArguments, and Program. */
function programsFromXml(text: string): string[] {
  const found: string[] = [];
  const args = /<key>\s*ProgramArguments\s*<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(text);
  if (args) for (const m of args[1]!.matchAll(/<string>([\s\S]*?)<\/string>/g)) found.push(unescapeXml(m[1]!));
  const program = /<key>\s*Program\s*<\/key>\s*<string>([\s\S]*?)<\/string>/.exec(text);
  if (program) found.push(unescapeXml(program[1]!));
  return found;
}

/** What a launchd job runs, from a binary file, through the Mac's own plutil. */
function programsFromBinary(file: string): string[] {
  try {
    const json = JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", file], { encoding: "utf8", timeout: 5_000, stdio: ["ignore", "pipe", "ignore"] }));
    const args: unknown[] = Array.isArray(json?.ProgramArguments) ? json.ProgramArguments : [];
    return [...args, json?.Program].filter((a): a is string => typeof a === "string");
  } catch {
    return [];
  }
}

/**
 * The heartbeat's home from one launchd job's file, or null when the job
 * doesn't run the heartbeat. Only a file that names its program is parsed.
 */
export function timerHome(file: string): string | null {
  const bytes = readSmall(file);
  if (bytes === null || !bytes.includes(PROGRAM)) return null;
  const programs = bytes.subarray(0, 8).toString("latin1").startsWith("bplist") ? programsFromBinary(file) : programsFromXml(bytes.toString("utf8"));
  for (const program of programs) {
    if (!isAbsolute(program) || !program.endsWith(PROGRAM)) continue;
    const home = normalize(program.slice(0, -PROGRAM.length)).replace(/\/+$/, "");
    if (home !== "" && isAbsolute(home)) return home;
  }
  return null;
}

/**
 * The homes of the heartbeats that run on this Mac, found from `home` (the
 * home folder): each timer's, in the order of their files' names. None when
 * no timer runs one, or under the test runner in the person's own home
 * folder. Only these count when asking whether the heartbeat starts
 * hand-offs: a home without a timer runs nothing.
 */
export function heartbeatTimerHomes(home: string = homedir(), env: NodeJS.ProcessEnv = process.env): string[] {
  if (!mayLook(home, env)) return [];
  const timers = join(home, "Library", "LaunchAgents");
  let files: string[] = [];
  try {
    files = readdirSync(timers)
      .filter((name) => name.endsWith(".plist"))
      .sort();
  } catch {
    // No timers.
  }
  const homes = new Set<string>();
  for (const name of files) {
    const found = timerHome(join(timers, name));
    if (found !== null) homes.add(found);
  }
  return [...homes];
}

/**
 * The heartbeat's homes for the guard to fence: those found by their timers
 * (heartbeatTimerHomes), else ~/.heartbeat if it is a folder, so a home left
 * by an uninstalled heartbeat stays fenced too. None when there is no
 * heartbeat, or under the test runner in the person's own home folder.
 */
export function heartbeatHomes(home: string = homedir(), env: NodeJS.ProcessEnv = process.env): string[] {
  const homes = heartbeatTimerHomes(home, env);
  if (homes.length === 0 && mayLook(home, env) && isFolder(join(home, DEFAULT_HEARTBEAT))) return [join(home, DEFAULT_HEARTBEAT)];
  return homes;
}

/** A job's settings that run `tasks start-handoffs`: its `check`, the command first. */
const RUNS_HANDOFFS = new RegExp(`(?:^|/)${COMMAND}\\s+start-handoffs(?:\\s|$)`);

/** Whether one job file runs `tasks start-handoffs`, and isn't switched off. */
function runsHandoffs(file: string): boolean {
  const bytes = readSmall(file);
  if (bytes === null) return false;
  const lines = bytes.toString("utf8").split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return false;
  const end = lines.indexOf("---", 1);
  if (end < 0) return false;
  let runs = false;
  for (const line of lines.slice(1, end)) {
    const m = /^([a-z-]+):\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    if (m[1] === "enabled" && m[2]!.toLowerCase() === "no") return false;
    if (m[1] === "check" && RUNS_HANDOFFS.test(m[2]!)) runs = true;
  }
  return runs;
}

/** Whether any of these heartbeat homes has a job, switched on, that runs `tasks start-handoffs`. */
export function handoffsJob(homes: string[]): boolean {
  for (const home of homes) {
    let names: string[] = [];
    try {
      names = readdirSync(join(home, "jobs")).filter((name) => name.endsWith(".md"));
    } catch {
      continue;
    }
    if (names.some((name) => runsHandoffs(join(home, "jobs", name)))) return true;
  }
  return false;
}

/**
 * What a run of `tasks start-handoffs` couldn't do, kept as a fixed code on
 * the second line of its note (Batch 39, B39-3): with Brega's own scheduler
 * its words go nowhere, so Settings and doctor read this instead. Never the
 * run's own words: only one of these codes is written, and anything else
 * found there reads as "unknown".
 * - usage-unread: Claude Code's usage couldn't be read, so due hand-offs wait.
 * - failed: something else went wrong (the run exited 2).
 */
export const HELD = ["usage-unread", "failed"] as const;
/** A code from the note, or "unknown" for anything else written there. */
export type Held = (typeof HELD)[number] | "unknown";

/**
 * Note that `tasks start-handoffs` ran now, with `mark` after the time (Brega's
 * own scheduler's label, for its runs: own-scheduler.ts), and on a line of
 * its own what it couldn't do, if anything. Never fails: the note is only a
 * hint for the window and doctor.
 */
export function markHandoffsRan(folder: string, mark = "", held: (typeof HELD)[number] | null = null): void {
  try {
    writeFileSync(join(folder, HANDOFFS_RAN), `${new Date().toISOString()}${mark}\n${held === null ? "" : `${held}\n`}`);
  } catch {
    // The run goes on without it.
  }
}

/** Whether `tasks start-handoffs` ran in the last 2 hours, by its note in the data folder. */
export function handoffsRanLately(folder: string, now: number = Date.now()): boolean {
  try {
    const at = statSync(join(folder, HANDOFFS_RAN)).mtimeMs;
    return at <= now + 60_000 && now - at <= RAN_LATELY_MS;
  } catch {
    return false;
  }
}

/**
 * What the last run couldn't do, if it ran in the last 2 hours: one of HELD,
 * "unknown" for anything else on its second line or after it, or null when
 * it held nothing (or ran longer ago, or left no note).
 */
export function handoffsHeld(folder: string, now: number = Date.now()): Held | null {
  if (!handoffsRanLately(folder, now)) return null;
  // Ran lately, so the note is there: one that can't be read, or is far too long for a time and a code, is unknown.
  const bytes = readSmall(join(folder, HANDOFFS_RAN));
  if (bytes === null || bytes.length > 1024) return "unknown";
  const [, held = "", ...rest] = bytes.toString("utf8").split("\n");
  if (rest.some((line) => line !== "")) return "unknown";
  if (held === "") return null;
  return (HELD as readonly string[]).includes(held) ? (held as Held) : "unknown";
}

// Brega's own scheduler (own-scheduler.ts), what can be read of it without
// touching anything: whether it is on, and whether a run was its own. Here,
// not there, so the one rule below (handoffsStarter) can be answered by the
// connector, which never reaches the file that switches it (Batch 39, B39-8).

/** Brega's own scheduler's launch agent: its label, under the app's ID, and so its file's name. */
export const OWN_LABEL = `${APP_ID}.start-handoffs`;
/** Set on each of its runs, as fixed text in its file: the run is Brega's own scheduler's. */
export const OWN_RUN_ENV = "TASKS_OWN_SCHEDULER";

/**
 * The home folder its file lives under. In the installed app (`testing`
 * false) the person's own, as the Mac records it, never HOME; under the test
 * runner, the HOME a test sets (Batch 38 review, B38-S4), but not in the app
 * people install, where the test runner's mark steers nothing.
 */
export function ownSchedulerHome(env: NodeJS.ProcessEnv, testing: boolean = underTest(env)): string {
  if (!testing || SHIPPED) return ownHome() ?? homedir();
  return env.HOME || homedir();
}

/**
 * Its launch agent's file, or null when it may not be looked for here
 * (under the test runner in the person's own home folder).
 */
export function ownFile(env: NodeJS.ProcessEnv = process.env): string | null {
  const home = ownSchedulerHome(env);
  if (!mayLook(home, env)) return null;
  return join(home, "Library", "LaunchAgents", `${OWN_LABEL}.plist`);
}

/** Whether Brega's own scheduler is on: its file is there. */
export function ownOn(env: NodeJS.ProcessEnv = process.env): boolean {
  const file = ownFile(env);
  return file !== null && existsSync(file);
}

/**
 * Whether a heartbeat found by its timer has a job, switched on, that runs
 * `tasks start-handoffs`. A ~/.heartbeat with no timer (left by an uninstall,
 * or a job file planted there) runs nothing, so it doesn't count. Never in
 * the person's own home under the test runner.
 */
export function heartbeatRunsHandoffs(env: NodeJS.ProcessEnv = process.env): boolean {
  const home = ownSchedulerHome(env);
  if (!mayLook(home, env)) return false;
  return handoffsJob(heartbeatTimerHomes(home, env));
}

/** The note `tasks start-handoffs` leaves for a run of Brega's own scheduler, after the time. */
const OWN_MARK = ` ${OWN_LABEL}`;

/** What a run of `tasks start-handoffs` notes after the time: its scheduler, when it is Brega's own. */
export const ranMark = (env: NodeJS.ProcessEnv) => (env[OWN_RUN_ENV] === "1" ? OWN_MARK : "");

/** Whether something other than Brega's own scheduler ran `tasks start-handoffs` in the last 2 hours. */
export function otherRanLately(folder: string, now: number = Date.now()): boolean {
  if (!handoffsRanLately(folder, now)) return false;
  try {
    return !readFileSync(join(folder, HANDOFFS_RAN), "utf8").slice(0, 200).includes(OWN_MARK);
  } catch {
    return false;
  }
}

/**
 * Whether something on this Mac starts hand-offs, by the same rule as the
 * Settings row (own-scheduler.ts, schedulerState), for a handed-off task's
 * line in the window and hand_off's answer: true while Brega's own scheduler
 * is on, the heartbeat's job is, or something other than Brega's own ran
 * `tasks start-handoffs` in the last 2 hours; false when none is, so at once
 * after Brega's own is switched off (B39-8); null when it can't be told
 * (under the test runner in the person's own home folder).
 */
export function handoffsStarter(env: NodeJS.ProcessEnv = process.env): boolean | null {
  if (ownOn(env)) return true;
  try {
    if (otherRanLately(dataFolder(env))) return true;
  } catch {
    // No data folder named under the test runner.
  }
  if (!mayLook(ownSchedulerHome(env), env)) return null;
  return heartbeatRunsHandoffs(env);
}

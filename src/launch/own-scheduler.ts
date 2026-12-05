// Brega's own scheduler for hand-offs (Batch 38): one launch agent in the
// person's ~/Library/LaunchAgents that runs the installed app's own
// `tasks start-handoffs` every 30 minutes, and once when it is loaded. It is
// switched on and off only in the Settings window (src/main/scheduler-switch.ts),
// by a click: nothing else in the app turns it on. Whether it is on is
// whether its file is there; no other setting says so.
//
// What goes in the file is fixed text, apart from one thing: the path of
// the installed app's `tasks` launcher, passed as an argument of its own (so
// no quoting can turn it into a command). Nothing from a task, the
// environment or a file an agent can write goes in.
//
// It runs a few fixed lines of /bin/sh rather than the launcher itself, so
// an app that is gone doesn't leave a job that fails every 30 minutes for
// ever: when the launcher isn't there, it waits a minute (an update that
// replaces the app takes seconds), looks again, and if it is still gone,
// removes its own file and unloads itself. Its output goes to /dev/null.
//
// Never twice: its runs carry OWN_RUN_ENV (fixed text in the file). When a
// heartbeat found by its timer has a job, switched on, that runs `tasks
// start-handoffs`, such a run steps aside: it exits at once, with nothing started (stepAside, which
// the command line asks before it opens the tasks file).
//
// Where it lives, what loads it and which app it runs never come from the
// environment in the installed app: the person's own home folder as the Mac
// records it, /bin/launchctl, and /Applications/Brega.app (ownPlaces). Only
// under the test runner may HOME, LAUNCHCTL_ENV and TASKS_APPS_DIR point
// them elsewhere (Batch 38 review, B38-S4).
//
// Under the test runner nothing here reads or writes the person's own
// ~/Library/LaunchAgents (only a made-up HOME a test sets), and launchctl is
// only ever the stand-in a test names in LAUNCHCTL_ENV.

import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { appParts, installedApp } from "../install/places.ts";
import { APP_NAME, COMMAND } from "../name.ts";
import { underTest } from "../under-test.ts";
import { heartbeatRunsHandoffs, otherRanLately, ownFile, ownOn, ownSchedulerHome, OWN_LABEL, OWN_RUN_ENV } from "./scheduler.ts";

// What can be read without touching anything (whether it is on, its file, who
// else starts hand-offs) lives in scheduler.ts, so the connector can answer
// from it without reaching this file (Batch 39, B39-8). Named here too.
export { heartbeatRunsHandoffs, otherRanLately, OWN_LABEL, OWN_RUN_ENV, ownFile, ownOn, ranMark } from "./scheduler.ts";

/** How often it runs, in seconds: every 30 minutes, as the heartbeat's job does. */
export const OWN_INTERVAL = 1800;
/** A stand-in for launchctl. Under the test runner it must be set before launchctl is ever run. */
export const LAUNCHCTL_ENV = "TASKS_LAUNCHCTL";
/** The Mac's own launchctl. */
const LAUNCHCTL = "/bin/launchctl";
/** How long its run waits for an app that isn't there before it removes itself, in seconds. */
export const GONE_WAIT = 60;

/** A step that can't be done here, in one plain line. */
export class OwnSchedulerError extends Error {}

/** Where the launch agent lives, what loads it, and the launcher it runs. */
export interface OwnPlaces {
  /** The home folder its file goes under (Library/LaunchAgents). */
  home: string;
  /** launchctl, or null under the test runner when a test named no stand-in. */
  launchctl: string | null;
  /** The installed app's own `tasks`, or null when it can't be worked out (a test that named no Applications folder). */
  command: string | null;
}

/**
 * Where its three places come from. In the installed app (`testing` false)
 * never from the environment: the home folder as the Mac records it,
 * /bin/launchctl, and /Applications. A program that starts the app with
 * other settings can't steer what the switch runs or writes. Under the test
 * runner, HOME, LAUNCHCTL_ENV and TASKS_APPS_DIR, so no test reaches the real ones.
 */
export function ownPlaces(env: NodeJS.ProcessEnv, testing: boolean = underTest(env)): OwnPlaces {
  if (!testing) return { home: ownSchedulerHome(env, false), launchctl: LAUNCHCTL, command: appParts(join("/Applications", `${APP_NAME}.app`)).command };
  let command: string | null = null;
  try {
    command = installedApp(env).command;
  } catch {
    // No Applications folder named: no app.
  }
  return { home: ownSchedulerHome(env, true), launchctl: env[LAUNCHCTL_ENV] || null, command };
}

/** The home folder the launch agent lives under. */
const homeOf = (env: NodeJS.ProcessEnv) => ownPlaces(env).home;

/** The installed app's own `tasks`, the only launcher the switch puts in the file, or null when it can't be worked out. */
export const ownAppCommand = (env: NodeJS.ProcessEnv): string | null => ownPlaces(env).command;

/** launchctl: the Mac's own, or under the test runner only a test's stand-in. */
export function launchctl(env: NodeJS.ProcessEnv = process.env): string {
  const program = ownPlaces(env).launchctl;
  if (program === null) throw new OwnSchedulerError(`A test must set ${LAUNCHCTL_ENV} to a stand-in.`);
  return program;
}

/**
 * The few fixed lines the launch agent runs, with the launcher's path as
 * $1. Only the label is put in, and it is fixed.
 */
export const OWN_SCRIPT = [
  `[ -x "$1" ] || { sleep ${GONE_WAIT}; [ -x "$1" ]; } || {`,
  `  rm -f "\${HOME:?}/Library/LaunchAgents/${OWN_LABEL}.plist"`,
  `  exec launchctl bootout "gui/$(id -u)/${OWN_LABEL}"`,
  `}`,
  `exec "$1" start-handoffs`,
].join("\n");

const xml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The launch agent's file, for the launcher at `command` (the installed app's own `tasks`). */
export function ownPlist(command: string): string {
  const strings = (items: string[]) => items.map((item) => `\t\t<string>${xml(item)}</string>`).join("\n");
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
    `<plist version="1.0">`,
    `<dict>`,
    `\t<key>Label</key>`,
    `\t<string>${OWN_LABEL}</string>`,
    `\t<key>ProgramArguments</key>`,
    `\t<array>`,
    strings(["/bin/sh", "-c", OWN_SCRIPT, "sh", command]),
    `\t</array>`,
    `\t<key>EnvironmentVariables</key>`,
    `\t<dict>`,
    `\t\t<key>${OWN_RUN_ENV}</key>`,
    `\t\t<string>1</string>`,
    `\t\t<key>PATH</key>`,
    `\t\t<string>/usr/bin:/bin:/usr/sbin:/sbin</string>`,
    `\t</dict>`,
    `\t<key>StartInterval</key>`,
    `\t<integer>${OWN_INTERVAL}</integer>`,
    `\t<key>RunAtLoad</key>`,
    `\t<true/>`,
    `\t<key>StandardOutPath</key>`,
    `\t<string>/dev/null</string>`,
    `\t<key>StandardErrorPath</key>`,
    `\t<string>/dev/null</string>`,
    `</dict>`,
    `</plist>`,
    ``,
  ].join("\n");
}

/** The launcher a launch agent's file runs, read back from it, or null if it isn't one of Brega's own. */
export function ownCommand(file: string): string | null {
  try {
    if (statSync(file).size > 64 * 1024) return null;
    const json = JSON.parse(
      spawnSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", file], { encoding: "utf8", timeout: 5_000 }).stdout,
    ) as { ProgramArguments?: unknown };
    const args = json.ProgramArguments;
    if (!Array.isArray(args) || args.length !== 5 || args[2] !== OWN_SCRIPT) return null;
    return typeof args[4] === "string" ? args[4] : null;
  } catch {
    return null;
  }
}

const runnable = (file: string) => {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

/** Who starts hand-offs on this Mac, as the Settings row says it. */
export type SchedulerState =
  /** Brega's own launch agent. */
  | "own"
  /** Brega's own is on, but the heartbeat's job is too, so Brega's steps aside. */
  | "aside"
  /** The heartbeat's job. Brega's own stays off. */
  | "heartbeat"
  /** Something else ran `tasks start-handoffs` in the last 2 hours. */
  | "other"
  /** Nothing: handed-off tasks won't start on their own. */
  | "none"
  /** Nothing, and Brega's own can't be turned on: the installed app's launcher isn't there. */
  | "no-app";

/**
 * Who starts hand-offs on this Mac. `command` is the installed app's
 * launcher (null when it can't be worked out), `data` the data folder.
 */
export function schedulerState(env: NodeJS.ProcessEnv, command: string | null, data: string | null): SchedulerState {
  const heartbeat = heartbeatRunsHandoffs(env);
  if (ownOn(env)) return heartbeat ? "aside" : "own";
  if (heartbeat) return "heartbeat";
  // Something else that starts them is said first, whether or not the app is in Applications (B38-S5).
  if (data !== null && otherRanLately(data)) return "other";
  if (command === null || !runnable(command)) return "no-app";
  return "none";
}

/** The first line a program printed, for a refusal. */
function firstLine(ran: { stdout?: string | null; stderr?: string | null; error?: Error; status?: number | null }): string {
  const text = ran.error?.message ?? (ran.stderr?.trim() || ran.stdout?.trim() || `it exited ${ran.status}`);
  return text.split("\n")[0]!.replace(/\.$/, "");
}

const domain = () => `gui/${process.getuid!()}`;

/**
 * Unload Brega's own launch agent, if launchd has it: true when it had it.
 * Not loaded counts as done: launchctl says "No such process" (3) or "Could not find service"
 * (113), as the Mac's own does for a label it doesn't have.
 */
function bootout(env: NodeJS.ProcessEnv): boolean {
  const ran = spawnSync(launchctl(env), ["bootout", `${domain()}/${OWN_LABEL}`], { encoding: "utf8", timeout: 30_000 });
  if (ran.status === 0) return true;
  if (ran.status === 3 || ran.status === 113) return false;
  throw new OwnSchedulerError(`launchctl couldn't unload it (${firstLine(ran)})`);
}

/**
 * Switch Brega's own scheduler on: write its file for `command` (the
 * installed app's own `tasks`) and load it. Refused while the heartbeat's
 * job starts hand-offs, or when the launcher isn't there. A load that fails
 * leaves no file behind.
 */
export function turnOn(env: NodeJS.ProcessEnv, command: string | null): void {
  const file = ownFile(env);
  if (file === null) throw new OwnSchedulerError("A test must set HOME to a made-up home folder.");
  if (heartbeatRunsHandoffs(env)) throw new OwnSchedulerError("the heartbeat's job already starts them");
  if (command === null || !runnable(command)) throw new OwnSchedulerError(`the ${COMMAND} command isn't in the installed app`);
  const program = launchctl(env);
  const folder = join(homeOf(env), "Library", "LaunchAgents");
  mkdirSync(folder, { recursive: true });
  // A copy already loaded (one left from before) goes first, so the new file is the one that runs.
  bootout(env);
  const temp = join(folder, `.${OWN_LABEL}-${randomBytes(6).toString("hex")}`);
  try {
    writeFileSync(temp, ownPlist(command), { flag: "wx", mode: 0o644 });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
  const ran = spawnSync(program, ["bootstrap", domain(), file], { encoding: "utf8", timeout: 30_000 });
  if (ran.status !== 0) {
    // A load that failed may still have loaded it (launchctl stopped at its time limit, say): unloaded too, so nothing runs.
    try {
      bootout(env);
    } catch {
      // The load's failure is the one to say.
    }
    rmSync(file, { force: true });
    throw new OwnSchedulerError(`launchctl couldn't load it (${firstLine(ran)})`);
  }
}

/**
 * Switch it off: unload it, whether or not its file is there (a job loaded
 * whose file was removed still runs), then remove its file. Nothing is left
 * behind. True when there was one to switch off: its file, or a job loaded.
 */
export function turnOff(env: NodeJS.ProcessEnv): boolean {
  const file = ownFile(env);
  if (file === null) return false;
  const there = existsSync(file);
  const loaded = bootout(env);
  rmSync(file, { force: true });
  return there || loaded;
}

/**
 * Why a run of `tasks start-handoffs` steps aside, or null when it goes on:
 * only a run of Brega's own scheduler, and only while the heartbeat's job
 * starts hand-offs.
 */
export function stepAside(env: NodeJS.ProcessEnv): string | null {
  if (env[OWN_RUN_ENV] !== "1") return null;
  if (!heartbeatRunsHandoffs(env)) return null;
  return `The heartbeat's job starts hand-offs on this Mac, so this run of ${APP_NAME}'s own scheduler stepped aside. Nothing was started.`;
}

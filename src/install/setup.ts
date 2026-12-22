// Setup: installs the app it comes in, and uninstalls it. It ships inside the
// app as bin/setup and runs on the app's own program in Node mode, so a Mac
// with only the app (no Node, no Homebrew) can be set up.
//
//   <the app>/Contents/Resources/app/bin/setup               install it
//   /Applications/Brega.app/Contents/Resources/app/bin/setup --uninstall
//
// Installing, each step safe to repeat, so running it again upgrades in place:
// 1. Put this app in /Applications, unless it is already there. If the
//    installed copy is open, it is closed first (its window side only: agents'
//    sessions running its connector carry on), then replaced in one step.
// 2. Link the command into ~/.local/bin.
// 3. Register the connector with Claude Code at user scope, as the app's own
//    program in Node mode running the bundled connector. One already called
//    "tasks" is replaced only if it is Brega's (connector-owner.ts): someone
//    else's is left, nothing is registered, and it says whose it seems to be
//    and how to remove it by hand (B39-7). It never asks: setup runs unattended.
//
// Uninstalling removes those three, and Brega's own launch agent for
// hand-offs if it was switched on in Settings (Batch 38: unloaded, then its
// file removed), and nothing else: the data folder, with
// every task in it, is never touched. A link or a connector called "tasks"
// that isn't Brega's is left, and it says so. The app is moved aside in one
// step before it is removed, so it is never left half removed in place.
//
// A step that can't be done says why in one plain line, and the others
// still run and say what they did.
//
// On a data folder sealed when the tasks moved to a new one (Batch 19), it
// does nothing and says so, installing or uninstalling: it never follows the
// move by itself. Given one of the test settings that would have it act
// somewhere else, the app people install does nothing and says so too
// (refused-settings.ts).
//
// Exit codes: 0 all done, 2 something went wrong (a plain line on stderr says
// what). It never exits 1.

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { APP_NAME, CONNECTOR } from "../name.ts";
import { refusedPlaces } from "../refused-settings.ts";
import { databaseFile, dataFolder } from "../store/index.ts";
import { sealedFile } from "../store/db.ts";
import { turnOff } from "../launch/own-scheduler.ts";
import { SEALED_ADVICE } from "../test-settings.ts";
import { appParts, claudeCommand, commandLink, installedApp, mayStopScheduler, openApp, plainEnv, PlaceError, refuseTestCopy, tilde, type AppParts } from "./places.ts";
import { connectorOwner, REMOVE_IT, whoseWords, type ConnectorOwner } from "./connector-owner.ts";

const FAILED = 2;

/** A step that couldn't be done. Its message is one plain line. */
class SetupError extends Error {}

/** What a run did, and what went wrong. */
interface Outcome {
  done: string[];
  problems: string[];
}

/** How long the open app gets to close before setup gives up. */
const CLOSE_WAIT_MS = 10_000;

const USAGE = [
  `Setup for ${APP_NAME}.`,
  "",
  `  setup               Install ${APP_NAME}: put it in Applications, link the tasks command`,
  "                      and register its connector with Claude Code. Run it again to upgrade.",
  `  setup --uninstall   Remove ${APP_NAME}, the link, the connector and its scheduler, if on. Your tasks stay.`,
].join("\n");

/** The app this setup came in: its program is the one running now. */
function thisApp(): AppParts {
  const app = dirname(dirname(dirname(process.execPath)));
  if (!app.endsWith(".app")) throw new SetupError(`Setup runs from inside ${APP_NAME}.app, with its own program.`);
  return appParts(app);
}

function samePlace(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

/** Wait without spinning. */
function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Close the installed app's window side if it is open. True if it was. */
function closeApp(app: AppParts): boolean {
  const pids = openApp(app.binary);
  if (pids.length === 0) return false;
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // Already gone.
    }
  }
  const giveUp = Date.now() + CLOSE_WAIT_MS;
  while (openApp(app.binary).some((pid) => pids.includes(pid))) {
    if (Date.now() > giveUp) throw new SetupError(`${APP_NAME} is open and didn't close. Quit it, then run setup again.`);
    pause(100);
  }
  return true;
}

function run(program: string, args: string[], env: NodeJS.ProcessEnv) {
  return spawnSync(program, args, { env: plainEnv(env), encoding: "utf8", timeout: 120_000 });
}

/** Why a file or folder couldn't be changed, in a few plain words, without error codes. */
function reason(error: unknown): string {
  const byCode: Record<string, string> = {
    EACCES: "the Mac didn't allow it",
    EPERM: "the Mac didn't allow it",
    ENOTEMPTY: "something in it couldn't be removed",
    ENOTDIR: "a file is in the way of a folder",
    EEXIST: "something else is already there",
    EISDIR: "a folder is in the way",
    ENOENT: "something it needed isn't there",
    EBUSY: "it is in use",
    EROFS: "the disk is read-only",
    ENOSPC: "the disk is full",
  };
  const e = (error ?? {}) as { code?: unknown; message?: unknown };
  if (typeof e.code === "string" && byCode[e.code]) return byCode[e.code]!;
  const message = typeof e.message === "string" ? e.message : String(error);
  // The first line only, without a leading code such as "EPERM: ".
  return message.split("\n")[0]!.replace(/^[A-Z_]{3,}: /, "").replace(/\.$/, "") || "an unknown error";
}

const APP_MANAGEMENT = "If macOS said it blocked it, allow your terminal under System Settings, Privacy and Security, App Management";

/** The first line a program printed, for a message. */
function firstLine(ran: { stdout?: string; stderr?: string; error?: Error }): string {
  const text = ran.error?.message ?? (ran.stderr?.trim() || ran.stdout?.trim() || "no reason given");
  return text.split("\n")[0]!.replace(/\.$/, "");
}

/** Where an app is put aside while it is replaced or removed. */
const asideOf = (app: AppParts) => join(dirname(app.app), `.${basename(app.app)}.old`);

/**
 * Copy the app into place beside the old one, then swap them in one step.
 * Says so if the old copy couldn't be removed afterwards (the new one is in
 * place all the same).
 */
function putInPlace(from: AppParts, to: AppParts, env: NodeJS.ProcessEnv): string | null {
  const folder = dirname(to.app);
  mkdirSync(folder, { recursive: true });
  const fresh = join(folder, `.${basename(to.app)}.new`);
  const old = asideOf(to);
  rmSync(fresh, { recursive: true, force: true });
  try {
    rmSync(old, { recursive: true, force: true });
  } catch (error) {
    throw new SetupError(`An old copy of ${APP_NAME} is in the way at ${tilde(old)}, and it couldn't be removed: ${reason(error)}. Remove it, then run setup again.`);
  }
  const copied = run("/usr/bin/ditto", [from.app, fresh], env);
  if (copied.status !== 0) {
    rmSync(fresh, { recursive: true, force: true });
    throw new SetupError(`Couldn't copy ${APP_NAME} into ${tilde(folder)}: ${firstLine(copied)}.`);
  }
  try {
    if (existsSync(to.app)) renameSync(to.app, old);
    renameSync(fresh, to.app);
  } catch (error) {
    rmSync(fresh, { recursive: true, force: true });
    // The installed copy goes back where it was, if it had been moved.
    if (!existsSync(to.app) && existsSync(old)) renameSync(old, to.app);
    throw new SetupError(`Couldn't replace ${APP_NAME} in ${tilde(folder)}: ${reason(error)}. ${APP_MANAGEMENT}, then run setup again.`);
  }
  try {
    rmSync(old, { recursive: true, force: true });
  } catch (error) {
    return `The old copy of ${APP_NAME} couldn't be removed (${reason(error)}). It is at ${tilde(old)}: remove it before you next run setup.`;
  }
  return null;
}

/**
 * Link the command into its folder, replacing an older link (never a file of
 * its own). Gives where a replaced link pointed, if not at this app's command.
 */
function linkCommand(app: AppParts, at: string): string | null {
  mkdirSync(dirname(at), { recursive: true });
  let found = null;
  try {
    found = lstatSync(at);
  } catch {
    // Nothing there yet.
  }
  if (found && !found.isSymbolicLink()) {
    throw new SetupError(`There is already a file of its own at ${tilde(at)}, so the command wasn't linked. Move it away, then run setup again.`);
  }
  const before = found ? readlinkSync(at) : null;
  // A new link beside it, moved over the old one in one step.
  const fresh = `${at}.new-${process.pid}`;
  rmSync(fresh, { force: true });
  symlinkSync(app.command, fresh);
  renameSync(fresh, at);
  return before !== null && before !== app.command ? before : null;
}

/** What Claude Code is told to run for the connector. */
function connectorConfig(app: AppParts) {
  return { type: "stdio", command: app.binary, args: [app.connector], env: { ELECTRON_RUN_AS_NODE: "1" } };
}

/**
 * Register the connector at user scope, replacing an older registration of
 * Brega's. One that isn't Brega's is left as it is, and nothing is registered.
 */
function registerConnector(app: AppParts, claude: string | null, env: NodeJS.ProcessEnv): void {
  if (!claude) {
    throw new SetupError("Claude Code isn't installed (no claude command found), so the connector wasn't registered. Install it, then run setup again.");
  }
  const found = connectorFound(claude, app, env);
  if (found !== null) {
    if (found.owner === "other") {
      throw new SetupError(`Claude Code already has a connector called "${CONNECTOR}" ${whoseWords(found.runs)}, so it was left and ${APP_NAME}'s wasn't registered. ${REMOVE_IT} again.`);
    }
    // Brega's, this app's or an older one's: removed first, since adding refuses a name that is taken.
    run(claude, ["mcp", "remove", "--scope", "user", CONNECTOR], env);
  }
  const added = run(claude, ["mcp", "add-json", "--scope", "user", CONNECTOR, JSON.stringify(connectorConfig(app))], env);
  if (added.status !== 0) {
    throw new SetupError(`Claude Code didn't register the connector (it said: ${firstLine(added)}), so agents can't reach your tasks. Run setup again.`);
  }
}

/**
 * Whose Claude Code's connector by that name is, or null when it has none.
 * Setup and uninstall judge it the same way (review B39R-6): an older
 * Brega's, from an app since moved, is Brega's to both.
 */
function connectorFound(claude: string, app: AppParts, env: NodeJS.ProcessEnv): ConnectorOwner | null {
  const got = run(claude, ["mcp", "get", CONNECTOR], env);
  if (got.error) throw new SetupError(`Couldn't ask Claude Code about the connector: ${reason(got.error)}.`);
  if (got.status !== 0) return null;
  return connectorOwner(`${got.stdout}\n${got.stderr}`, app);
}

/**
 * Do one step. One that can't be done is a problem, and false comes back.
 * `doing` names it for a problem nobody foresaw ("link the tasks command"),
 * so every problem is one plain line and the other steps still say theirs.
 */
function step(outcome: Outcome, doing: string, work: () => string | null): boolean {
  try {
    const said = work();
    if (said) outcome.done.push(said);
    return true;
  } catch (error) {
    if (error instanceof PlaceError) throw error;
    outcome.problems.push(error instanceof SetupError ? error.message : `Couldn't ${doing}: ${reason(error)}.`);
    return false;
  }
}

function install(env: NodeJS.ProcessEnv): Outcome {
  const outcome: Outcome = { done: [], problems: [] };
  // Every place first, so a place that can't be worked out stops it before anything is done.
  const from = thisApp();
  const to = installedApp(env);
  const link = commandLink(env);
  const claude = claudeCommand(env);
  const placed = step(outcome, `put ${APP_NAME} in ${tilde(dirname(to.app))}`, () => {
    if (samePlace(from.app, to.app)) return `${APP_NAME} is in ${tilde(dirname(to.app))}.`;
    const wasOpen = closeApp(to);
    const leftover = putInPlace(from, to, env);
    if (leftover) outcome.problems.push(leftover);
    const put = `Put ${APP_NAME} in ${tilde(dirname(to.app))}.`;
    return wasOpen ? `${put} It was open, so it was closed to update it: open it again from Applications.` : put;
  });
  // The link and the connector point into the installed app, so they wait for it.
  if (!placed) return outcome;
  step(outcome, `link the tasks command into ${tilde(dirname(link))}`, () => {
    const replaced = linkCommand(to, link);
    const linked = `Linked the tasks command into ${tilde(dirname(link))}`;
    return replaced === null ? `${linked}.` : `${linked}, in place of a link to ${tilde(replaced)}.`;
  });
  step(outcome, "register the connector with Claude Code", () => {
    registerConnector(to, claude, env);
    return "Registered the connector with Claude Code. Sessions started from now on have it.";
  });
  return outcome;
}

function uninstall(env: NodeJS.ProcessEnv): Outcome {
  const outcome: Outcome = { done: [], problems: [] };
  const app = installedApp(env);
  const link = commandLink(env);
  const claude = claudeCommand(env);
  const data = dataFolder(env);

  step(outcome, "remove the connector from Claude Code", () => {
    if (!claude) return "Claude Code isn't installed, so there was no connector to remove.";
    // Only Brega's own: a connector someone else called "tasks" stays.
    const found = connectorFound(claude, app, env);
    if (found === null) return `Claude Code had no connector called "${CONNECTOR}" to remove.`;
    if (found.owner === "other") return `Claude Code's connector called "${CONNECTOR}" doesn't run ${APP_NAME}'s, so it was left.`;
    const removed = run(claude, ["mcp", "remove", "--scope", "user", CONNECTOR], env);
    if (removed.status !== 0) throw new SetupError(`Claude Code didn't remove the connector (it said: ${firstLine(removed)}).`);
    return "Removed the connector from Claude Code.";
  });

  // Before the app goes, so it never runs a removed app: unloaded, then its file removed.
  step(outcome, `remove ${APP_NAME}'s own scheduler for hand-offs`, () => (mayStopScheduler(env) && turnOff(env) ? `Removed ${APP_NAME}'s own scheduler for hand-offs.` : null));

  step(outcome, `remove the tasks command from ${tilde(dirname(link))}`, () => {
    let target: string;
    try {
      target = readlinkSync(link);
    } catch {
      return existsSync(link) ? `${tilde(link)} isn't a link to ${APP_NAME}, so it was left.` : null;
    }
    if (target !== app.command) return `${tilde(link)} points somewhere else (${tilde(target)}), so it was left.`;
    rmSync(link);
    return `Removed the tasks command from ${tilde(dirname(link))}.`;
  });

  step(outcome, `remove ${APP_NAME} from ${tilde(dirname(app.app))}`, () => {
    const where = tilde(dirname(app.app));
    const aside = asideOf(app);
    if (!existsSync(app.app)) {
      if (!existsSync(aside)) return `${APP_NAME} wasn't in ${where}.`;
      rmSync(aside, { recursive: true, force: true });
      return `Removed what was left of ${APP_NAME} from ${where}.`;
    }
    closeApp(app);
    // Moved aside in one step first, so a removal the Mac stops part way never leaves half an app in Applications.
    try {
      rmSync(aside, { recursive: true, force: true });
      renameSync(app.app, aside);
    } catch (error) {
      throw new SetupError(`Couldn't remove ${APP_NAME} from ${where}: ${reason(error)}. ${APP_MANAGEMENT}, then run setup --uninstall again.`);
    }
    try {
      rmSync(aside, { recursive: true, force: true });
    } catch (error) {
      throw new SetupError(`Took ${APP_NAME} out of ${where}, but couldn't remove all of it (${reason(error)}). What is left is at ${tilde(aside)}: run setup --uninstall again to remove it.`);
    }
    return `Removed ${APP_NAME} from ${where}.`;
  });

  outcome.done.push(`Your tasks are still in ${tilde(data)}. Install ${APP_NAME} again and they are there.`);
  return outcome;
}

/** Refuse a data folder left behind, sealed, when the tasks moved to a new one. */
function refuseSealed(env: NodeJS.ProcessEnv): void {
  const data = dataFolder(env);
  if (sealedFile(databaseFile(data))) {
    throw new SetupError(
      `${tilde(data)} holds your tasks as they were before they moved to a new folder, sealed so nothing more is written there. Setup changed nothing. ${SEALED_ADVICE}`,
    );
  }
}

function main(argv: string[]): number {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h" || argv[0] === "help")) {
    process.stdout.write(USAGE + "\n");
    return 0;
  }
  const removing = argv.length === 1 && argv[0] === "--uninstall";
  if (argv.length > 0 && !removing) {
    process.stderr.write(`Setup doesn't take "${argv.join(" ")}". Run it with --help to see what it takes.\n`);
    return FAILED;
  }
  let outcome: Outcome;
  try {
    const refused = refusedPlaces(process.env);
    if (refused !== null) throw new SetupError(refused);
    refuseTestCopy(process.env);
    refuseSealed(process.env);
    outcome = removing ? uninstall(process.env) : install(process.env);
  } catch (error) {
    const known = error instanceof SetupError || error instanceof PlaceError;
    process.stderr.write(known ? `${(error as Error).message}\n` : `Something went wrong: ${reason(error)}.\n`);
    return FAILED;
  }
  if (outcome.done.length > 0) process.stdout.write(outcome.done.join("\n") + "\n");
  if (outcome.problems.length > 0) process.stderr.write(outcome.problems.join("\n") + "\n");
  return outcome.problems.length > 0 ? FAILED : 0;
}

// Anything that slips past is still a failure, never exit 1.
process.exitCode = FAILED;
const fail = (error: unknown) => {
  process.stderr.write(`Something went wrong: ${reason(error)}.\n`);
  process.exit(FAILED);
};
process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);
process.exitCode = main(process.argv.slice(2));

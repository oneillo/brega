// Where the things a start needs are: Rex, Claude Code, the program that
// brings Rex forward, the pane's program and the connector, and the folder
// a session works in. The window's Start (src/main/start.ts) and the
// hand-offs build a LaunchSetup with launchSetup().
//
// Rex and Claude Code are found as the heartbeat finds them (its spec, "An
// attended run", point 9): a test's stand-in first, then the usual places.
// Under the test runner a stand-in must be set, as the data folder must, so
// no test can start the real Rex or Claude Code by forgetting one.
//
// Neither is assumed (Batch 14): Start says, before a click, which one this
// Mac lacks and where to get it (startNeeds). The folder sessions work in is
// the one a file in the data folder names, a folder inside the home folder
// (workFolder). Without one, a session you start works in the home folder,
// and a hand-off doesn't start (index.ts).

import { accessSync, closeSync, constants, existsSync, fstatSync, openSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, normalize } from "node:path";
import { dataFolder } from "../store/index.ts";
import { underTest } from "../under-test.ts";
import { agentsFolder } from "./agents.ts";
import { formerFolders, heldIn, IN_HOME, INSIDE, NO_WORK_IN, SECRETS } from "./guard.ts";
import { heartbeatHomes } from "./scheduler.ts";
import type { LaunchSetup } from "./index.ts";

/** The rex command. Default: Rex's own, then Homebrew's, then /usr/local/bin. */
export const REX_ENV = "TASKS_REX";
/** The claude command. Default: its installer's place (~/.local/bin), then Homebrew's, then /usr/local/bin, then its older installer's (~/.claude/local). */
export const CLAUDE_ENV = "TASKS_CLAUDE";

/** Where to get Rex, which runs each agent's session. */
export const REX_URL = "https://www.superlogical.com/rex";
/** Where to get Claude Code. */
export const CLAUDE_URL = "https://code.claude.com/docs";
/** The program Show in Rex runs to bring Rex forward. Default /usr/bin/open. */
export const OPEN_ENV = "TASKS_OPEN";

/** Rex's app, which "Show in Rex" brings forward. */
export const REX_APP_ID = "com.superlogical.rex";

/** Something a start needs that isn't there. Its message is one plain line. */
export class SetupMissing extends Error {}

export const runnable = (file: string) => {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

/**
 * A command: the test's stand-in if the variable is set, else the first of
 * `places` that can be run. Full paths, since the heartbeat runs the hand-offs
 * with only /usr/bin:/bin on the PATH, and an app opened from the Finder has
 * little more.
 */
function find(env: NodeJS.ProcessEnv, variable: string, what: string, places: string[], url: string): string {
  const set = env[variable];
  if (set) return set;
  if (underTest(env)) throw new SetupMissing(`A test must set ${variable} to a stand-in for ${what}.`);
  const found = places.find(runnable);
  if (found) return found;
  const home = env.HOME || homedir();
  throw new SetupMissing(`${what} isn't on this Mac (looked in ${places.map((p) => p.replace(home, "~")).join(", ")}). Get it at ${url}`);
}

/** Where Rex's command is looked for, in order: Rex's own, then Homebrew's, then /usr/local/bin. */
export function rexPlaces(home: string): string[] {
  return [
    join(home, "Library", "Application Support", "com.superlogical.rex", "RexServer", "Versions", "Current", "Rex Server.app", "Contents", "MacOS", "rex"),
    "/opt/homebrew/bin/rex",
    "/usr/local/bin/rex",
  ];
}

/**
 * Where Claude Code's command is looked for, in order: where its installers
 * put it. Its own installer (~/.local/bin), Homebrew's two places (where npm
 * also puts it, with Homebrew's Node or the one from nodejs.org), and its
 * older installer's folder, last, so a Mac that found it before finds the
 * same one. A login shell is never asked.
 */
export function claudePlaces(home: string): string[] {
  return [join(home, ".local", "bin", "claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude", join(home, ".claude", "local", "claude")];
}

/** The rex command. Throws SetupMissing when Rex isn't installed. */
export function rexCommand(env: NodeJS.ProcessEnv = process.env): string {
  return find(env, REX_ENV, "Rex", rexPlaces(env.HOME || homedir()), REX_URL);
}

/** The claude command. Throws SetupMissing when Claude Code isn't installed. */
export function claudeCommand(env: NodeJS.ProcessEnv = process.env): string {
  return find(env, CLAUDE_ENV, "Claude Code", claudePlaces(env.HOME || homedir()), CLAUDE_URL);
}

/** Whether a command is on this Mac: its stand-in, or one of its places. Null under the test runner with no stand-in set: it can't be told. */
function onThisMac(env: NodeJS.ProcessEnv, variable: string, places: string[]): boolean | null {
  const set = env[variable];
  if (set) return runnable(set);
  if (underTest(env)) return null;
  return places.some(runnable);
}

/** Whether Rex is on this Mac: false when it isn't, null under the test runner with no stand-in set. */
export const rexHere = (env: NodeJS.ProcessEnv = process.env) => onThisMac(env, REX_ENV, rexPlaces(env.HOME || homedir()));

/**
 * Which tools Start needs that this Mac lacks: true for each one missing.
 * The window says it in its own words (src/main/start.ts). Under the test
 * runner with no stand-in set, neither counts as missing.
 */
export function startNeeds(env: NodeJS.ProcessEnv = process.env): { claude: boolean; rex: boolean } {
  const home = env.HOME || homedir();
  return { claude: onThisMac(env, CLAUDE_ENV, claudePlaces(home)) === false, rex: rexHere(env) === false };
}

/** The program that brings Rex forward. Under the test runner, only a stand-in. */
export function openCommand(env: NodeJS.ProcessEnv = process.env): string {
  const set = env[OPEN_ENV];
  if (set) return set;
  if (underTest(env)) throw new SetupMissing(`A test must set ${OPEN_ENV} to a stand-in for open.`);
  return "/usr/bin/open";
}

/** The file at the top of the data folder that names the folder sessions work in. */
export const WORK_FOLDER_FILE = "work-folder";

/** A path's names: as given, and where it really is if a link is on the way. */
const namesOf = (path: string): string[] => {
  const given = normalize(path).replace(/(.)\/+$/, "$1");
  try {
    const real = realpathSync(given);
    return real === given ? [given] : [given, real];
  } catch {
    return [given];
  }
};

/** Whether `path` is inside `folder` (not the folder itself). */
const inside = (path: string, folder: string) => path.startsWith(folder === "/" ? "/" : `${folder}/`) && path !== folder;

/** Whether any of a path's names is one of a folder's names, or inside it. */
const within = (path: string[], folder: string[]) => path.some((p) => folder.some((f) => p === f || inside(p, f)));

/** Why a hand-off doesn't start when no work-folder file names a folder it may use: a session nobody watches never works in the home folder. */
export const NEEDS_WORK_FOLDER = "hand-offs need a work-folder file naming a folder inside your home folder";

/**
 * The places a work folder may not be, in the home folder: those the guard
 * keeps a session nobody watches out of (guard.ts). Claude Code's own
 * folder, the launchd jobs, ~/.local, where your secrets are kept, and each
 * heartbeat's home with the folder that holds it, unless that folder is the
 * home folder or holds it. A work folder there would be fenced off, or would
 * take the folder of tools out of the guard. The heartbeat's rule is wider
 * than the guard's on purpose: the guard leaves the folder of tools open
 * when the work folder is inside it, so a work folder there is refused.
 */
function offLimits(home: string): string[][] {
  const homes = namesOf(home);
  const fixed = [...IN_HOME, ...SECRETS].map((p) => namesOf(join(home, p)));
  const heartbeats = heartbeatHomes(home).flatMap((found) => {
    const own = namesOf(found);
    const holder = namesOf(dirname(own[0]!));
    return within(homes, holder) ? [own] : [own, holder];
  });
  return [...fixed, ...heartbeats];
}

/**
 * The places a work folder may not be because a session nobody watches
 * can't write there: the guard's INSIDE names at the top of the home folder
 * (git's settings and hooks, the shell's start-up files, an agent's
 * instructions). Read from the guard's own list, so a name added there is
 * refused here too.
 */
const unwritable = (home: string): string[][] => INSIDE.map((name) => namesOf(join(home, name)));

/** The refusal for a work folder in each of the guard's NO_WORK_IN folders: a name added there must be given one here. */
const HELD: Record<(typeof NO_WORK_IN)[number], WorkFolderRefusal> = { ".git": "git-folder", ".claude": "claude-folder" };

/** Why a folder can't be where sessions work (judgeWorkFolder). The window says each in plain words (src/window/settings.ts). */
export type WorkFolderRefusal =
  /** Nothing named. */
  | "blank"
  /** A space at either end, a line break, or one of { } * ? [ ] \, which the guard can't name exactly. */
  | "characters"
  /** Not a full path, nor one that starts with ~/. */
  | "not-full"
  /** No folder there. */
  | "missing"
  /** The home folder itself. */
  | "home"
  /** Not inside the home folder by every name: outside it, or through a link to a place outside it. */
  | "outside-home"
  /** The data folder, or a folder inside it. */
  | "data"
  /** A folder the tasks were moved out of, or one inside it. */
  | "former"
  /** The list of folders the tasks were moved out of can't be read, so none can be checked. */
  | "former-unreadable"
  /** One of the places the guard fences off (offLimits). */
  | "fenced"
  /** One of the places the guard lets no session nobody watches write (unwritable): ~/.config/git or ~/.git/hooks, say. */
  | "unwritable"
  /** In a repo's .git folder, at any depth (the guard's NO_WORK_IN). */
  | "git-folder"
  /** In a project's .claude folder, at any depth (the guard's NO_WORK_IN). */
  | "claude-folder";

/**
 * The one judge of a folder for sessions to work in, as the work-folder
 * file's line names it: the folder, or why it can't be one. The line is a
 * full path, or one that starts with ~/ for a folder in the home folder. It
 * is refused when it is empty, has a space at either end or a line break,
 * isn't full, or holds a character the guard can't name exactly
 * ({ } * ? [ ] \), and when it doesn't name a folder that is there,
 * strictly inside the home folder by every name (so not the home folder
 * itself, nor through a link to a folder outside it). It may not be the data
 * folder or a folder inside it, nor a folder the tasks were moved out of or
 * one inside it (guard.ts, formerFolders; none when that list can't be
 * read), nor in one of the places the guard fences off (offLimits) or
 * lets no session nobody watches write (unwritable), nor in a repo's .git or
 * a project's .claude at any depth (guard.ts, NO_WORK_IN).
 * namedWorkFolder reads the file through it at every start, and the window's
 * Settings judges a folder chosen there by it before writing the file.
 */
export function judgeWorkFolder(line: string, data: string, home: string): { folder: string } | { refused: WorkFolderRefusal } {
  const refused = (why: WorkFolderRefusal) => ({ refused: why });
  if (line === "") return refused("blank");
  if (line !== line.trim() || /[\r\n]/.test(line)) return refused("characters");
  const typed = line.startsWith("~/") ? join(home, line.slice(2)) : line;
  if (!isAbsolute(typed)) return refused("not-full");
  if (/[{}*?[\]\\]/.test(typed)) return refused("characters");
  const folder = normalize(typed).replace(/(.)\/+$/, "$1");
  try {
    if (!statSync(folder).isDirectory()) return refused("missing");
  } catch {
    return refused("missing");
  }
  const names = namesOf(folder);
  const homes = namesOf(home);
  if (!names.every((name) => homes.some((h) => inside(name, h)))) return refused(names.some((name) => homes.includes(name)) ? "home" : "outside-home");
  if (within(names, namesOf(data))) return refused("data");
  let former: string[];
  try {
    former = formerFolders(data);
  } catch {
    return refused("former-unreadable");
  }
  if (former.some((folder) => within(names, namesOf(folder)))) return refused("former");
  if (offLimits(home).some((place) => within(names, place))) return refused("fenced");
  if (unwritable(home).some((place) => within(names, place))) return refused("unwritable");
  const held = names.flatMap((name) => homes.flatMap((h) => heldIn(name, h) ?? []))[0];
  if (held !== undefined) return refused(HELD[held.name]);
  return { folder };
}

/**
 * The line the work-folder file holds, trimmed, or null when there is no
 * file Brega reads: none, not a plain file (a pipe or a device could hold
 * the read up for good), too long, or an empty line.
 */
function workFolderLine(data: string): string | null {
  const file = join(data, WORK_FOLDER_FILE);
  let text: string;
  try {
    if (!statSync(file).isFile()) return null;
    const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const found = fstatSync(fd);
      if (!found.isFile() || found.size > 4096) return null;
      text = readFileSync(fd, "utf8");
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
  return text.trim() === "" ? null : text.trim();
}

/**
 * The folder the work-folder file names, judged by judgeWorkFolder; or,
 * when it names one Brega can't use (renamed, moved, a link out of the home
 * folder now), the line and why (B39-5: Settings tells that apart from none
 * chosen); or null when there is no file Brega reads.
 */
export function chosenWorkFolder(data: string, home: string): { folder: string } | { line: string; refused: WorkFolderRefusal } | null {
  const line = workFolderLine(data);
  if (line === null) return null;
  const judged = judgeWorkFolder(line, data, home);
  return "folder" in judged ? judged : { line, refused: judged.refused };
}

/** The folder the work-folder file names, or null when it names none Brega can use. */
export function namedWorkFolder(data: string, home: string): string | null {
  const chosen = chosenWorkFolder(data, home);
  return chosen !== null && "folder" in chosen ? chosen.folder : null;
}

/**
 * The folder a started session works in: the one the work-folder file in
 * the data folder names, else the home folder. One folder for every task,
 * so Claude Code's trust in it is asked for once, not once per task. A
 * hand-off never starts in the home folder (index.ts, NEEDS_WORK_FOLDER).
 */
export function workFolder(data: string, home: string = homedir()): string {
  return namedWorkFolder(data, home) ?? home;
}

/** Whether two paths are the same folder, by any of their names. */
export const sameFolder = (a: string, b: string) => namesOf(a).some((x) => namesOf(b).includes(x));

/** The programs a session runs on: the pane's program and the connector, and what runs them. */
export interface Programs {
  /** Runs the two in Node mode: the app's own program (with ELECTRON_RUN_AS_NODE=1), or Node in the repo. */
  node: string;
  pane: string;
  connector: string;
}

/**
 * The programs that ship next to this code. Built into the app, this code is
 * dist/*.cjs, run by the app's own program, and the two are dist/pane.cjs
 * and dist/connector.cjs beside it. Run from src/ (the repo's own command,
 * on Homebrew's Node), they are found in src/ above the program that runs.
 */
export function ownPrograms(): Programs {
  const bundled = typeof __dirname === "string" ? __dirname : null;
  if (bundled !== null) {
    return { node: process.execPath, pane: join(bundled, "pane.cjs"), connector: join(bundled, "connector.cjs") };
  }
  let folder = process.argv[1] ? dirname(realpathSync(process.argv[1])) : process.cwd();
  for (let i = 0; i < 6; i++) {
    const pane = join(folder, "src", "launch", "pane.ts");
    const connector = join(folder, "src", "connector", "main.ts");
    if (existsSync(pane) && existsSync(connector)) return { node: process.execPath, pane, connector };
    folder = dirname(folder);
  }
  throw new SetupMissing("Can't find the program that runs a session in Rex. Install the app again.");
}

/**
 * Everything a start needs, found on this Mac (or the test's stand-ins):
 * the one finder, for Start in the window and for the hand-offs. Throws
 * SetupMissing, with one plain line, when Rex or Claude Code isn't
 * installed. The program that brings Rex forward is only looked for when
 * Show in Rex needs it.
 */
export function launchSetup(env: NodeJS.ProcessEnv = process.env): LaunchSetup {
  const data = dataFolder(env);
  return {
    rex: rexCommand(env),
    claude: claudeCommand(env),
    dataFolder: data,
    open: env[OPEN_ENV] || undefined,
    agentsFolder: agentsFolder(env),
    workFolder: workFolder(data, env.HOME || homedir()),
    home: env.HOME || homedir(),
    ...ownPrograms(),
  };
}

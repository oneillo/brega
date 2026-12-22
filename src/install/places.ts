// Where an installed copy of the app lives, where its command is linked, how
// to find Claude Code, and the app that is open: the one place that setup
// (which puts things there) and `tasks doctor` (which checks them) share.
//
// Tests point every place at a throwaway folder through the environment
// (test-settings.ts; the app people install takes none of it).
// Under the test runner a place left unset is refused, as the data folder
// is, so no test can reach the real /Applications, ~/.local/bin or Claude
// Code's settings by forgetting one.

import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { claudePlaces, runnable } from "../launch/setup.ts";
import { APP_NAME, COMMAND } from "../name.ts";
import { mustSet, SHIPPED, testSetting, type TestSetting } from "../test-settings.ts";
import { underTest } from "../under-test.ts";

/** A place a test forgot to set. Its message is one plain line. */
export class PlaceError extends Error {}

const PLACE_FOR_A_TEST = "a throwaway folder or a stand-in";

function place(env: NodeJS.ProcessEnv, which: TestSetting, real: () => string): string {
  const set = testSetting(env, which);
  if (set) return set;
  if (underTest(env)) throw new PlaceError(mustSet(which, PLACE_FOR_A_TEST));
  return real();
}

/** Every place setup and uninstall change, or name: a test copy needs them all named. */
const TEST_COPY_NEEDS = ["apps", "bin", "claude", "dataDir"] as const satisfies readonly TestSetting[];

/**
 * Refuse to install or remove anything at the real places from a copy that
 * takes test settings (scripts/package.mjs --test-build): the app in
 * /Applications must be one that takes none. One place left out is enough:
 * the rest would be changed for a copy that is soon gone. Under the test runner
 * a place left unset is refused above, in its own words.
 */
export function refuseTestCopy(env: NodeJS.ProcessEnv, testing: boolean = underTest(env)): void {
  if (SHIPPED || testing) return;
  const unset = TEST_COPY_NEEDS.find((which) => !testSetting(env, which));
  if (unset === undefined) return;
  throw new PlaceError(`This copy of ${APP_NAME} is only for its own tests. Nothing was changed. ${mustSet(unset, PLACE_FOR_A_TEST)} Make one to install with: node scripts/package.mjs`);
}

/**
 * Whether this copy's uninstall may switch off the app's own scheduler for
 * hand-offs. Outside the test runner that is always the Mac's real one, which
 * no setting moves (own-scheduler.ts), so a test copy leaves it alone.
 */
export const mayStopScheduler = (env: NodeJS.ProcessEnv, testing: boolean = underTest(env)): boolean => SHIPPED || testing;

/** The parts of an app bundle that setup and doctor use. */
export interface AppParts {
  /** The app itself, Brega.app. */
  app: string;
  infoPlist: string;
  /** Its own program: the window normally, Node with ELECTRON_RUN_AS_NODE=1. */
  binary: string;
  /** The launcher linked into ~/.local/bin. */
  command: string;
  /** The launcher that installs and uninstalls the app. */
  setup: string;
  /** The bundled command line and connector, which the binary runs in Node mode. */
  cli: string;
  connector: string;
}

/** The parts of the app bundle at `app`. The program inside carries the app's name. */
export function appParts(app: string): AppParts {
  const contents = join(app, "Contents");
  const own = join(contents, "Resources", "app");
  return {
    app,
    infoPlist: join(contents, "Info.plist"),
    binary: join(contents, "MacOS", APP_NAME),
    command: join(own, "bin", COMMAND),
    setup: join(own, "bin", "setup"),
    cli: join(own, "dist", "cli.cjs"),
    connector: join(own, "dist", "connector.cjs"),
  };
}

/** The app as installed: /Applications/Brega.app. */
export function installedApp(env: NodeJS.ProcessEnv): AppParts {
  return appParts(join(place(env, "apps", () => "/Applications"), `${APP_NAME}.app`));
}

/** Where the command is linked: ~/.local/bin/tasks. */
export function commandLink(env: NodeJS.ProcessEnv): string {
  return join(place(env, "bin", () => join(homedir(), ".local", "bin")), COMMAND);
}

/**
 * The claude command (a test's stand-in, as for Start), or null if there is none.
 * First where Start and the hand-offs look (claudePlaces, with the home they
 * use), so all three find the same one; then the PATH, so setup can still
 * register the connector for a Claude Code only the shell knows. Doctor says
 * when the one found is somewhere Start won't look.
 */
export function claudeCommand(env: NodeJS.ProcessEnv): string | null {
  const set = place(env, "claude", () => "");
  if (set) return runnable(set) ? set : null;
  const onPath = (env.PATH ?? "").split(":").filter(Boolean).map((folder) => join(folder, "claude"));
  return [...claudePlaces(env.HOME || homedir()), ...onPath].find(runnable) ?? null;
}

/** A path as a person reads it: ~ for the home folder. */
export function tilde(path: string, home = homedir()): string {
  return path === home || path.startsWith(home + "/") ? "~" + path.slice(home.length) : path;
}

/** The environment for a program this one starts: without the switch that runs the app's program as Node. */
export function plainEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const copy = { ...env };
  delete copy.ELECTRON_RUN_AS_NODE;
  return copy;
}

/**
 * The process IDs of the app's window side running from `binary`: the
 * program on its own, or with only switches after it ("--inspect=0", say).
 * The app's program also runs the command line, the connector and setup in
 * Node mode, and those have a file or "-e" after it, so they never count:
 * an upgrade leaves agents' sessions running.
 */
export function openApp(binary: string): number[] {
  const ps = spawnSync("/bin/ps", ["-axww", "-o", "pid=,args="], { encoding: "utf8" });
  if (ps.status !== 0) return [];
  const pids: number[] = [];
  for (const line of ps.stdout.split("\n")) {
    const m = /^\s*(\d+) (.*)$/.exec(line);
    if (!m) continue;
    const [pid, args] = [Number(m[1]), m[2]!];
    if (pid === process.pid) continue;
    if (args !== binary && !args.startsWith(binary + " ")) continue;
    const after = args.slice(binary.length).split(" ").filter(Boolean);
    if (after.every((word) => word.startsWith("--") || word.startsWith("-psn_"))) pids.push(pid);
  }
  return pids;
}

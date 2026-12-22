// The app people install takes no test setting (test-settings.shipped.ts).
// Most are ignored without a word. Ignoring one of these would make someone's
// trial run act on the real thing, so the run stops instead, with one plain
// line and nothing changed: setup and uninstall (src/install/setup.ts), the
// tasks command (src/cli/run.ts), the connector (src/connector/main.ts) and
// the window (src/main/main.ts, for the data folder). The repo's own programs
// and the test copy take the settings, so nothing is refused there.
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { APP_NAME } from "./name.ts";
import { dataFolder } from "./store/index.ts";
import { mustSet, SHIPPED } from "./test-settings.ts";
import { underTest } from "./under-test.ts";

/** The data folder's setting, by its name in the environment. */
export const DATA_DIR = "TASKS_DATA_DIR";
/** Where setup puts things, and the claude it registers the connector with. */
const SETUP_PLACES = ["TASKS_APPS_DIR", "TASKS_BIN_DIR", "TASKS_CLAUDE"];

const refusal = (names: string[]) =>
  `This ${APP_NAME} doesn't take ${names.join(" or ")}, which ${names.length === 1 ? "is" : "are"} only for its own tests. Nothing was changed. Unset ${names.length === 1 ? "it" : "them"}, then try again.`;

const real = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

/** Whether DATA_DIR names a folder other than the real one. Naming the real one is fine: a session an earlier Brega started does. */
function otherFolder(env: NodeJS.ProcessEnv): boolean {
  const set = env[DATA_DIR];
  return Boolean(set) && real(set!) !== real(dataFolder(env));
}

/** Why the tasks command, the connector or the window doesn't run, or null when it may. Under the test runner the app people install never does. */
export function refusedFolder(env: NodeJS.ProcessEnv): string | null {
  if (!SHIPPED) return null;
  if (underTest(env)) return mustSet("dataDir", "a throwaway folder");
  return otherFolder(env) ? refusal([DATA_DIR]) : null;
}

/** Why setup or uninstall doesn't run, or null when it may. */
export function refusedPlaces(env: NodeJS.ProcessEnv): string | null {
  if (!SHIPPED) return null;
  const names = SETUP_PLACES.filter((name) => env[name]);
  if (names.length > 0) return refusal(names);
  return refusedFolder(env);
}

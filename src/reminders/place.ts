// Where Brega's Reminders helper sits inside Brega.app, what it is called,
// and the line macOS shows when it asks for access: the one place that
// packaging (scripts/package.mjs, which puts the helper there) and the bridge
// (which starts it) share.

import { dirname, join } from "node:path";
import { APP_ID, APP_NAME } from "../name.ts";

/** The helper's own app, in Brega.app/Contents/Helpers. */
export const HELPER_APP = `${APP_NAME} Reminders.app`;

/** Its program's name, inside it. */
export const HELPER_PROGRAM = `${APP_NAME} Reminders`;

/** Its own ID, under the app's. Fixed, as the app's is: macOS keeps the permission by it. */
export const HELPER_ID = `${APP_ID}.reminders`;

/** What scripts/build.mjs compiles the helper's program to, in dist/. */
export const HELPER_BUILT = "reminders-helper";

/** The line macOS shows under its question when Brega asks for access to Reminders. */
export const USAGE_LINE = `${APP_NAME} adds and reads reminders only in the lists you pick in its Settings: one for you and one you share.`;

/**
 * The helper in the Brega.app this code runs from, or null when it runs from
 * the source folder (the repo's own command), which has no helper. Built into
 * the app, this code is Contents/Resources/app/dist/*.cjs.
 */
export function ownHelper(): string | null {
  if (typeof __dirname !== "string") return null;
  const contents = dirname(dirname(dirname(__dirname)));
  return join(contents, "Helpers", HELPER_APP);
}

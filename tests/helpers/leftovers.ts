// What macOS keeps for the test copies of the app (their preferences and saved
// window state), left behind when a test file was stopped before its clean-up
// ran. ./check removes any older than an hour, as it does throwaway folders:
//
//   node tests/helpers/leftovers.ts ~/Library
//
// Only names that start with the test ID prefix are touched. The real app's
// preferences (app.brega.tasks.plist) and everything else are never touched.
import { lstatSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { APP_ID } from "../../src/name.ts";

/** Every test copy's ID starts with this (tests/install-helpers.ts). */
export const TEST_ID_PREFIX = `${APP_ID}.test.`;

/** The folders in a Library that macOS keeps an app's leftovers in. */
const KEPT_IN = ["Preferences", "Saved Application State"];

/** Remove test copies' leftovers in `library` untouched for `olderThanMs`. Gives the paths removed. */
export function sweepTestIds(library: string, olderThanMs = 60 * 60 * 1000, now = Date.now()): string[] {
  const removed: string[] = [];
  for (const kept of KEPT_IN) {
    let names: string[];
    try {
      names = readdirSync(join(library, kept));
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.startsWith(TEST_ID_PREFIX)) continue;
      const path = join(library, kept, name);
      try {
        if (now - lstatSync(path).mtimeMs < olderThanMs) continue;
        rmSync(path, { recursive: true, force: true });
        removed.push(path);
      } catch {
        // Gone already, or not ours to remove: left as it is.
      }
    }
  }
  return removed;
}

if (import.meta.main) {
  const library = process.argv[2];
  if (!library) {
    console.error("Give the Library folder to sweep.");
    process.exit(1);
  }
  sweepTestIds(library);
}

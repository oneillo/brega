// A throwaway folder for one test, removed when the test ends, pass or fail.
// Every test that needs a data folder uses this, never the real one.
// ./check also clears ones a killed run left behind.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

export const SCRATCH_PREFIX = "tasks-test-";

/**
 * Remove a folder, and never fail the clean-up: a program the test started
 * may still be writing into it, and a throw here would stop the clean-up that
 * closes that program. Whatever is left, ./check clears an hour later.
 */
export function removeQuietly(folder: string): void {
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // Left for ./check.
  }
}

/** A new empty folder, removed after the test. */
export function scratchFolder(t: TestContext): string {
  const folder = mkdtempSync(join(tmpdir(), SCRATCH_PREFIX));
  t.after(() => removeQuietly(folder));
  return folder;
}

/**
 * What tells a caller apart, removed from a child's environment unless the
 * test sets it: a session's token, the mark Claude Code puts in its
 * shells (tests often run in one, and it would make the child an agent), and
 * the nobody-watching mark a relay's sessions carry (Batch 37: the checks run
 * in one).
 */
const WHO_IS_CALLING = ["TASKS_SESSION_TOKEN", "CLAUDECODE", "TASKS_NOBODY_WATCHING"];

/** An environment for a child program: this one's, pointed at `dataDir`, with no session token and no agent's mark. */
export function childEnv(dataDir: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, TASKS_DATA_DIR: dataDir, ...extra };
  for (const name of WHO_IS_CALLING) if (!(name in extra)) delete env[name];
  return env;
}

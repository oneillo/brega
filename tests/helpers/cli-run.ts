// Runs the real tasks command (bin/tasks) as a child program, the way a
// scheduler and a person do, pointed at a scratch data folder.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { TestContext } from "node:test";
import { databaseFile, openStore, type Store } from "../../src/store/index.ts";
import { TEST_AGENTS } from "./connector-client.ts";
import { childEnv } from "./scratch.ts";

export const BIN = fileURLToPath(new URL("../../bin/tasks", import.meta.url));

export interface Ran {
  code: number | null;
  out: string;
  err: string;
}

/**
 * The PATH a test gives, with the folder of the Node running the tests at
 * its end. bin/tasks looks for Node 24 in Homebrew's places, then on the
 * PATH, so a test that gives a bare PATH ("/usr/bin:/bin", as a scheduler
 * does) still runs on a Mac whose Node 24 came from anywhere else. A test
 * about Node being missing runs the command itself, not through here.
 */
export function withTestNode(path: string): string {
  const own = dirname(process.execPath);
  const parts = path.split(":").filter(Boolean);
  return parts.includes(own) ? path : [...parts, own].join(":");
}

/** Run `tasks <args>` (or another copy of the command, `bin`) against `dataDir`, with no session token unless `env` gives one, the test agents unless it gives its own, and this Node on its PATH. */
export function tasks(dataDir: string, args: string[], env: Record<string, string> = {}, bin: string = BIN): Ran {
  const child = childEnv(dataDir, { TASKS_AGENTS_DIR: TEST_AGENTS, ...env });
  child.PATH = withTestNode(child.PATH ?? "");
  const ran = spawnSync(bin, args, { env: child, encoding: "utf8", timeout: 30_000 });
  if (ran.error) throw ran.error;
  return { code: ran.status, out: ran.stdout, err: ran.stderr };
}

/** Run it with --json, check it worked and printed JSON only, and give back what it printed. */
export function tasksJson<T = any>(dataDir: string, args: string[], env: Record<string, string> = {}): T {
  const ran = tasks(dataDir, [...args, "--json"], env);
  if (ran.code !== 0) throw new Error(`tasks ${args.join(" ")} exited ${ran.code}: ${ran.err}`);
  if (ran.err !== "") throw new Error(`tasks ${args.join(" ")} wrote to stderr: ${ran.err}`);
  return JSON.parse(ran.out) as T;
}

/** The store in `dataDir`, opened in the test itself to set things up, closed after the test. */
export function storeIn(t: TestContext, dataDir: string): Store {
  const store = openStore(databaseFile(dataDir));
  t.after(() => store.close());
  return store;
}

/** Spelled by its number: a hook keeps the character itself out of every file. */
export const EM_DASH = String.fromCodePoint(8212);

/** Exited 2, with exactly one plain line on stderr (no codes, no stack trace) and nothing on stdout. */
export function assertFailsPlainly(ran: Ran, says: RegExp): void {
  assert.equal(ran.code, 2, `exit code (stderr: ${ran.err})`);
  assert.equal(ran.out, "", "nothing on stdout");
  assert.match(ran.err, /^[^\n]+\n$/, "one line on stderr");
  assert.match(ran.err, says);
  assert.doesNotMatch(ran.err, /SQLITE|ERR_|Error:|\bat \S+:\d+/, "no codes or stack traces");
  assert.ok(!ran.err.includes(EM_DASH), "no em dashes");
}

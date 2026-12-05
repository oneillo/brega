// A time limit for each test file. ./check loads this into Node's test runner
// (--import), which passes it on to every test file it starts, each in a
// process of its own. tests/helpers/window.ts imports it too, so a window test
// file has the limit however it is run, by ./check or by itself. A file still
// running at its limit is stopped with every program still running below it
// (the app's hidden window and its helpers, the command line, stand-ins), and
// fails with one line naming it. Without this, a test that waits forever
// holds up the whole run: in Batch 29 one window test file hung for 3 hours
// 42 minutes until someone stopped its window by hand.
//
// Node's own --test-timeout is not enough: it fails a test that runs too long,
// but the file's process stays open while the app's window is connected to it.
//
// Not covered: a file stuck in a loop that never lets go of Node's event loop
// (no timer can run then). Every hang seen so far was a wait, which this stops.
// A program that left the file's process tree (a pane program the rex stand-in
// starts on its own) isn't found; it gives up by itself within two minutes.

import { spawnSync } from "node:child_process";
import { writeSync } from "node:fs";
import { relative } from "node:path";
import { childrenOf, descendantsOf } from "./processes.ts";

/**
 * Five minutes. Measured on 2026-11-25 (Batch 30) on the maintainer's Mac, in a full
 * run of the tests with four files at a time (149 s in all): the slowest file,
 * tests/install-setup.test.ts, took 39 seconds, the next 25. Three times the
 * slowest is about 2 minutes, under the floor of five the roadmap set, so the
 * limit is that floor: nearly eight times the slowest, room for a busy Mac.
 * A file that grows past about 100 seconds should raise it.
 */
export const LIMIT_SECONDS = 300;

/** Set to a number of seconds to give the files a different limit: tests of this limit use a short one. */
export const LIMIT_SETTING = "TASKS_TEST_FILE_LIMIT_SECONDS";

/**
 * How long the programs below a stopped file have to end on their own once
 * asked (SIGTERM), before what is left is stopped hard (SIGKILL). The app
 * quits within it (about 50 ms when measured) and removes the folder
 * Chromium keeps its one-copy lock in (B39-21); a hard stop leaves that
 * folder in the system temp folder.
 */
export const GRACE_MS = 2_000;

/**
 * Those of `pids` still running. One that has ended but that this file
 * hasn't collected yet (a zombie) has ended. Without `ps`, each that is there at all counts.
 */
function stillRunning(pids: number[]): number[] {
  if (pids.length === 0) return [];
  const ps = spawnSync("/bin/ps", ["-o", "pid=,stat=", "-p", pids.join(",")], { encoding: "utf8" });
  if (ps.error || typeof ps.stdout !== "string") {
    return pids.filter((pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    });
  }
  return ps.stdout
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(([pid, stat]) => pid && stat && !stat.startsWith("Z"))
    .map(([pid]) => Number(pid));
}

/** Send `signal` to each, and say nothing of one already gone. */
function signal(pids: number[], name: NodeJS.Signals): void {
  for (const pid of pids) {
    try {
      process.kill(pid, name);
    } catch {
      // Already gone.
    }
  }
}

/**
 * Stop this file: one line naming it, then every program still running below
 * it, then the file itself with exit code 1. Only the programs the file
 * started itself are asked to stop (SIGTERM), so each takes its own helpers
 * down (the app, asked with its helpers at once, hangs); after up to GRACE_MS,
 * whatever is still running below is stopped hard (SIGKILL). The grace is
 * waited out on timers, not by holding the thread: with the thread held,
 * the app didn't finish quitting (measured, Batch 39).
 * The exit comes whatever fails on the way, so a stop can never leave the
 * file running.
 */
export function stop(seconds: number, below: (root: number) => number[] = descendantsOf, own: (root: number) => number[] = childrenOf): void {
  let pids: number[] = [];
  try {
    const file = relative(process.cwd(), process.argv[1] ?? "") || "A test file";
    const limit = seconds % 60 === 0 ? `${seconds / 60} minute${seconds === 60 ? "" : "s"}` : `${seconds} seconds`;
    try {
      writeSync(2, `\n${file} ran past its time limit of ${limit} and was stopped, with every program still running below it.\n`);
    } catch {
      // Nowhere to say it: the exit code still fails the file.
    }
    // Every process is found first, so none is left behind with no parent to
    // trace it by. What still runs after the grace is stopped hard, by those
    // numbers.
    pids = below(process.pid);
    signal(own(process.pid).filter((pid) => pids.includes(pid)), "SIGTERM");
  } catch {
    // The list of processes couldn't be had. The app's window still closes
    // as the file exits (Playwright stops it then).
    process.exit(1);
  }
  const until = Date.now() + GRACE_MS;
  const check = (): void => {
    try {
      const left = stillRunning(pids);
      if (left.length > 0 && Date.now() < until) {
        setTimeout(check, 50);
        return;
      }
      signal(left, "SIGKILL");
    } catch {
      // ps failed: what is left closes as the file exits, as above.
    }
    process.exit(1);
  };
  setTimeout(check, 50);
}

let timer: NodeJS.Timeout | undefined;

/**
 * Give this file a limit of its own, counted from now. For a file that
 * must run longer than the rest (tests/pictures.ts). The setting still wins.
 */
export function setLimit(seconds: number): void {
  if (!process.env.NODE_TEST_CONTEXT) return;
  clearTimeout(timer);
  const limit = Number(process.env[LIMIT_SETTING]) || seconds;
  // unref: a file that finishes in time exits as it would without this.
  timer = setTimeout(() => stop(limit), limit * 1000).unref();
}

// Only in a test file's own process (the runner marks it), not in the runner
// itself, which would otherwise stop the whole run.
setLimit(LIMIT_SECONDS);

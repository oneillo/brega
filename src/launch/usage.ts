// How much of the plan's usage is spent, read from Claude Code's own /usage
// report, for the hand-off run (handoffs.ts): due hand-offs wait while it is
// high. The report is a local command: it makes no model request and spends
// nothing.
//
// It runs as `claude -p ... --output-format stream-json --verbose /usage`
// in an empty folder of its own, with a clean environment (no session
// token, no switch that runs the app's program as Node) and a time limit.
// Each line it prints is a JSON object; the assistant's carries a
// `usage_report` whose `rate_limits.limits` lists the meters, each with a
// `kind` and a `percent`. Two count here: "weekly_all" (the plan's week, all
// models) and "session" (the 5-hour window). Seen in Claude Code's own
// output on 2026-11-30. A meter whose `resets_at` has passed counts as 0:
// its window has started again since the figure was taken.
//
// Its PATH is the system's folders with the folder claude was found in
// first, so a claude that is a script run by a program beside it (as npm
// installs it, with node) still runs.
//
// The folder is removed whatever happens, a stop (SIGTERM, SIGINT, SIGHUP)
// included, and so is the report's program and anything it started: once
// claude has ended, whatever it left running in its process group is
// stopped too, so it can't hold the output open.

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";

/** The two meters, in percent, or why they couldn't be read (one plain line). */
export type UsageReading = { week: number; fiveHours: number } | { unreadable: string };

/** The longest the report may take. It answers in a second or two; one that hangs is given up. */
export const USAGE_SECONDS = 20;

/** The most of its output that is kept. The report is a few kilobytes. */
const MOST_OUTPUT = 1_000_000;

const STOPS = ["SIGTERM", "SIGINT", "SIGHUP"] as const;
const SIGNAL_NUMBER: Record<(typeof STOPS)[number], number> = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 };

/** Ask `claude` for its /usage report and read the two meters from it. Never throws. */
export async function readUsage(claude: string, options: { home?: string; seconds?: number } = {}): Promise<UsageReading> {
  const seconds = options.seconds ?? USAGE_SECONDS;
  let folder: string;
  try {
    folder = mkdtempSync(join(tmpdir(), "tasks-usage-"));
  } catch (error) {
    return { unreadable: `There was no temporary folder to run Claude Code's /usage report in (${firstLine(error)})` };
  }
  const user = process.env.USER || safeUser();
  const env: NodeJS.ProcessEnv = {
    HOME: options.home ?? homedir(),
    USER: user,
    LOGNAME: process.env.LOGNAME || user,
    PATH: `${dirname(claude)}:/usr/bin:/bin:/usr/sbin:/sbin`,
    TMPDIR: tmpdir(),
    LANG: "en_US.UTF-8",
  };
  const args = ["-p", "--restricted", "--strict-mcp-config", "--no-session-persistence", "--output-format", "stream-json", "--verbose", "/usage"];

  let child: ReturnType<typeof spawn> | null = null;
  // The whole process group, even once claude itself has ended: something it
  // started may still be running.
  const stopGroup = () => {
    if (child?.pid === undefined) return;
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // Nothing left in it.
    }
  };
  const stopAll = () => {
    stopGroup();
    rmSync(folder, { recursive: true, force: true });
  };
  const onStop = (signal: (typeof STOPS)[number]) => {
    stopAll();
    process.exit(128 + SIGNAL_NUMBER[signal]);
  };
  for (const signal of STOPS) process.on(signal, onStop);
  try {
    return await new Promise<UsageReading>((resolve) => {
      let out = "";
      let done = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (reading: UsageReading) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(reading);
      };
      try {
        // Its own process group, so a stop ends it and whatever it started.
        child = spawn(claude, args, { cwd: folder, env, stdio: ["ignore", "pipe", "ignore"], detached: true });
      } catch (error) {
        finish({ unreadable: `Claude Code's /usage report couldn't start (${firstLine(error)})` });
        return;
      }
      timer = setTimeout(() => {
        stopAll();
        finish({ unreadable: `Claude Code's /usage report didn't answer within ${seconds} ${seconds === 1 ? "second" : "seconds"}` });
      }, seconds * 1000);
      child.stdout!.setEncoding("utf8");
      child.stdout!.on("data", (chunk: string) => {
        if (out.length < MOST_OUTPUT) out += chunk;
      });
      child.on("error", (error) => finish({ unreadable: `Claude Code's /usage report couldn't start (${firstLine(error)})` }));
      // What it printed stays in the pipe: stopping what claude left behind
      // only lets the output end, so "close" comes at once.
      child.on("exit", stopGroup);
      child.on("close", (code, signal) => {
        if (code !== 0) finish({ unreadable: `Claude Code's /usage report ended with ${signal ? `signal ${signal}` : `code ${code}`}` });
        else finish(parseUsage(out));
      });
    });
  } finally {
    for (const signal of STOPS) process.off(signal, onStop);
    stopAll();
  }
}

/**
 * The two meters from the report's output: the last usage report an
 * assistant line carries. A meter whose reset time is before `now` counts
 * as 0.
 */
export function parseUsage(output: string, now: number = Date.now()): UsageReading {
  let report: unknown = null;
  for (const line of output.split("\n")) {
    if (!line.trim()) continue;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    if (isObject(message) && message.type === "assistant" && isObject(message.usage_report)) report = message.usage_report;
  }
  if (!isObject(report)) return { unreadable: "Claude Code's /usage report gave no usage. Is it signed in with your plan?" };
  const limits = isObject(report.rate_limits) ? report.rate_limits.limits : undefined;
  if (!Array.isArray(limits)) return { unreadable: "Claude Code's /usage report gave no limits. Is it signed in with your plan?" };
  const percent = (kind: string): number | null => {
    const row = limits.find((r) => isObject(r) && r.kind === kind);
    if (!isObject(row) || typeof row.percent !== "number" || !Number.isFinite(row.percent)) return null;
    // A reset time that can't be read leaves the figure as it is.
    const resets = typeof row.resets_at === "string" ? Date.parse(row.resets_at) : NaN;
    return resets <= now ? 0 : row.percent;
  };
  const week = percent("weekly_all");
  const fiveHours = percent("session");
  if (week === null || fiveHours === null) {
    const missing = [week === null ? "the week" : null, fiveHours === null ? "the 5-hour window" : null].filter(Boolean).join(" or ");
    return { unreadable: `Claude Code's /usage report gave no figure for ${missing}` };
  }
  return { week, fiveHours };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function firstLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.split("\n")[0]!.trim() || "an unknown error";
}

function safeUser(): string {
  try {
    return userInfo().username;
  } catch {
    return "";
  }
}

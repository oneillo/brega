// The run of due hand-offs (spec, "Hand-offs"; roadmap Batch 3, item 2).
// Whatever runs `tasks start-handoffs` on a schedule calls it (on the
// owner's Mac, the heartbeat's job, every half hour):
// it ends sessions whose Rex pane is gone, then starts each hand-off whose
// time has come, oldest first, as a session in Rex you can watch, up to
// a daily cap. It acts as the app, never as you.
//
// The store keeps the rules that matter, whoever calls it, so this stays
// short: a hand-off is started only while it is still due (checked under the
// start's own lock), never on a task waiting for your OK, one session at
// a time, and a session that ends with its task unfinished gives the task
// back to be tried once more, then to you with the reason.
//
// While the plan's usage is high (USAGE_HOLD), due hand-offs wait: nothing
// is started, no try is used, and each task stays as it is. Usage is read
// once per run, and only when a hand-off is due (usage.ts). A reading that
// fails holds too, and says why (usageUnread), so the command can report it
// as a failure rather than as nothing to do.

import type { Actor, SessionRecord, Store, Task } from "../store/index.ts";
import { endGoneSessions, startOnTask, type LaunchSetup, type StartResult } from "./index.ts";
import { runnable } from "./setup.ts";
import { readUsage, type UsageReading } from "./usage.ts";

/**
 * The most hand-off sessions started in one day, tries again included. It
 * stops a loop (an agent handing off task after task, a start that keeps
 * failing) from filling Rex. Counted from the store's records, so it holds
 * however often the run is called.
 */
export const HANDOFFS_PER_DAY = 10;

/**
 * When due hand-offs wait instead of starting: at this percent or more of
 * the plan's week (all models), or of its 5-hour window, as Claude Code's
 * /usage report gives them. So a session nobody watches never spends the
 * last of a limit you may want for yourself. Change the two numbers here
 * to suit your plan.
 */
export const USAGE_HOLD = { week: 70, fiveHours: 85 };

/** Who starts a hand-off: the app, never you. Its reason goes on the task's trail. */
export const HANDOFF_STARTER: Actor = { kind: "app", why: "its hand-off was due" };

/** What the run needs from the launcher. Tests pass stand-ins. */
export interface Launcher {
  start(store: Store, setup: LaunchSetup, actor: Actor, taskId: number, agent: string, options: { handoff: boolean }): Promise<StartResult>;
  endGone(store: Store, setup: LaunchSetup): Promise<SessionRecord[]>;
  /** The plan's usage, from Claude Code's /usage report (usage.ts). Never throws. */
  usage(setup: LaunchSetup): Promise<UsageReading>;
}

/** The real launcher (src/launch/index.ts). */
export const LAUNCHER: Launcher = { start: startOnTask, endGone: endGoneSessions, usage: (setup) => readUsage(setup.claude, { home: setup.home }) };

export interface HandoffRun {
  /** The daily cap it kept to. */
  cap: number;
  /** How many hand-offs were due after the gone sessions were ended. */
  due: number;
  /** Sessions whose pane was gone, ended first. */
  ended: SessionRecord[];
  started: { task: Task; session: SessionRecord }[];
  /** Starts that failed, with the launcher's reason, and the task as it is now: due again, or back with you. */
  failed: { task: Task; message: string; now: Task }[];
  /** Due, but past today's cap: they start tomorrow. */
  overCap: Task[];
  /** Due, but Rex isn't running: nothing changed, and they start at the first check once it is. */
  waitForRex: Task[];
  /** Due, but usage is high or couldn't be read: nothing changed, and they start at a check once it is lower. */
  waitForUsage: Task[];
  /** Why they wait for usage, naming the meter and its figure ("Your plan's week is at 72% (...)"), or null. */
  usageHold: string | null;
  /** When they wait because usage couldn't be read: why, in a sentence of its own. Else null. */
  usageUnread: string | null;
  /** Why the run couldn't do all its work (Rex or Claude Code isn't on this Mac, say), or null. */
  problem: string | null;
}

/**
 * Start the hand-offs whose time has come. `setup` finds the rex and claude
 * commands and the data folder; it is asked once, and if it throws, nothing
 * is started and the run says why. Throws only if the store does.
 */
export async function startDueHandoffs(
  store: Store,
  setup: () => LaunchSetup,
  launcher: Launcher = LAUNCHER,
  cap: number = HANDOFFS_PER_DAY,
): Promise<HandoffRun> {
  const run: HandoffRun = { cap, due: 0, ended: [], started: [], failed: [], overCap: [], waitForRex: [], waitForUsage: [], usageHold: null, usageUnread: null, problem: null };
  let found: LaunchSetup | null = null;
  try {
    found = setup();
  } catch (error) {
    run.problem = said(error);
  }
  // First, so a session whose pane is gone doesn't hold its task for good:
  // a hand-off it left unfinished is due again, and starts below.
  if (found) {
    try {
      run.ended = await launcher.endGone(store, found);
    } catch (error) {
      run.problem = `Couldn't check for sessions whose Rex pane is gone: ${said(error)}`;
    }
  }

  const due = store.handoffsDue(HANDOFF_STARTER);
  run.due = due.length;
  if (!found) return run;
  // Once, and only when one could start. With no Claude Code on this Mac
  // nothing can start (the launcher says so below), so there is nothing to
  // hold.
  if (due.length > 0 && startedToday(store, cap) < cap && runnable(found.claude)) {
    const reading = await launcher.usage(found);
    run.usageHold = holdFor(reading);
    if ("unreadable" in reading) run.usageUnread = sentence(reading.unreadable);
    if (run.usageHold !== null) {
      run.waitForUsage = due;
      return run;
    }
  }
  for (const task of due) {
    if (run.waitForRex.length > 0) {
      run.waitForRex.push(task);
      continue;
    }
    if (startedToday(store, cap) >= cap) {
      run.overCap.push(task);
      continue;
    }
    let result: StartResult;
    try {
      result = await launcher.start(store, found, HANDOFF_STARTER, task.id, task.who!, { handoff: true });
    } catch (error) {
      result = { ok: false, code: "failed", message: said(error) };
    }
    if (result.ok) {
      run.started.push({ task, session: result.session });
    } else if (result.rexMissing) {
      // Rex isn't on this Mac: nothing was started or changed, and none of the rest can start either. They stay due.
      run.problem = result.message;
      break;
    } else if (result.rexDown) {
      // Rex isn't running (quit, updating, restarting): nothing to do now, and nothing was changed, so this one and the rest wait for it.
      run.waitForRex.push(task);
    } else if (result.code !== "not_due" && result.code !== "running") {
      // "not_due" and "running": another start took it first. Nothing to say.
      // The reason alone: the line that says it names the task and the agent itself (review F6).
      run.failed.push({ task, message: result.reason ?? result.message, now: store.getTask(HANDOFF_STARTER, task.id) });
    }
  }
  return run;
}

/**
 * Why hand-offs wait for this reading, in words that start a sentence and
 * name each meter and its figure, or null when they may start. A reading
 * that failed holds.
 */
export function holdFor(reading: UsageReading, limits = USAGE_HOLD): string | null {
  if ("unreadable" in reading) return `Couldn't read your plan's usage: ${sentence(reading.unreadable)}`;
  const week = reading.week >= limits.week;
  const hours = reading.fiveHours >= limits.fiveHours;
  if (week && hours) {
    return `Your plan's week is at ${shownPercent(reading.week)} and its 5-hour window at ${shownPercent(reading.fiveHours)} (the limits for hand-offs are ${limits.week}% and ${limits.fiveHours}%)`;
  }
  if (week) return `Your plan's week is at ${shownPercent(reading.week)} (the limit for hand-offs is ${limits.week}%)`;
  if (hours) return `Your plan's 5-hour window is at ${shownPercent(reading.fiveHours)} (the limit for hand-offs is ${limits.fiveHours}%)`;
  return null;
}

/** Ends with a full stop unless it ends a sentence already. */
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/** A percent as the report gives it, to one decimal place at most. */
const shownPercent = (n: number) => `${Math.round(n * 10) / 10}%`;

/** Hand-off sessions started since the start of today, on the Mac's clock as the store keeps it, counted up to `cap`. */
function startedToday(store: Store, cap: number): number {
  const now = new Date(store.now());
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return store.sessions(HANDOFF_STARTER, { handoff: true, startedSince: midnight.toISOString(), limit: cap }).length;
}

/** One plain line from whatever was thrown. */
function said(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.split("\n")[0]!.trim() || "an unknown error";
}

/**
 * Where the launcher finds rex, claude and the tasks: the one finder, in
 * src/launch/setup.ts (stand-ins through TASKS_REX and TASKS_CLAUDE, full
 * paths otherwise, since the heartbeat runs this with a bare PATH).
 */
export { launchSetup as launchSetupFrom } from "./setup.ts";

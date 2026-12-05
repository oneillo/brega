// tasks start-handoffs: what runs the hand-offs, on a schedule. Any
// scheduler can run it: a launchd job, say, or a heartbeat job whose check
// is this command (on the owner's Mac, the latter). Each run notes
// the time in the data folder, so the window knows something runs it
// (src/launch/scheduler.ts). It starts the hand-offs whose time has come
// (src/launch/handoffs.ts) and says so, one plain line each. Then it makes
// the day's copy of the tasks file if it isn't made yet; a copy that fails
// adds a line on stderr and never changes the exit code.
//
// Exit codes, as the heartbeat reads a check's:
//   0  it started at least one: what it printed is the news, and the
//      heartbeat shows its first line in a notification
//   1  nothing to start now (none due, another start took them, today's
//      cap, Rex isn't running, or the plan's usage is high): they start at
//      a later check, and the job doesn't pause itself for any of these.
//      The heartbeat says nothing for a 1, so a hold is quiet.
//   2  something went wrong: every due hand-off failed to start, Rex or
//      Claude Code wasn't found, the file couldn't be opened, a session
//      the app started ran it, or the plan's usage couldn't be read (due
//      hand-offs wait then too, with nothing changed). The first line says
//      what. The heartbeat logs it, and after three 2s in a row pauses the
//      job and tells you. Brega's own scheduler hears none of it (its
//      output goes to /dev/null), so a 2 also leaves a fixed code in the
//      run's note, never its words, for Settings and doctor to show
//      (scheduler.ts, HELD; B39-3).
//
// Who may run it: the heartbeat and you at your terminal, and a Claude
// Code shell in a session you started yourself (it only starts what is due
// anyway, which the heartbeat would start at its next tick). Not a session
// the app started (it has a token): such a session works on its one task,
// and one nobody watches hands nothing on.

import { APP_NAME, COMMAND } from "../name.ts";
import { dataFolder, SESSION_TOKEN_ENV, StoreError, type Store } from "../store/index.ts";
import { LAUNCHER, launchSetupFrom, startDueHandoffs, type HandoffRun, type Launcher } from "../launch/handoffs.ts";
import { markHandoffsRan, ranMark, type HELD } from "../launch/scheduler.ts";
import type { LaunchSetup } from "../launch/index.ts";
import { agentLabel } from "../store/inputs.ts";
import { shown } from "./words.ts";

const STARTED = 0;
const NOTHING = 1;
const FAILED = 2;

interface Output {
  out(text: string): void;
  err(text: string): void;
}

/** Stand-ins for tests: the launcher, and where rex and claude are. */
export interface StartHandoffsParts {
  launcher?: Launcher;
  setup?: () => LaunchSetup;
}

/** Null if this caller may start hand-offs, or why not, in one plain line. Checked before the file is opened. */
export function handoffsRefusal(env: NodeJS.ProcessEnv): string | null {
  if (!env[SESSION_TOKEN_ENV]) return null;
  return `This session was started by ${APP_NAME}, so it can't start hand-offs. Whatever runs ${COMMAND} start-handoffs on a schedule starts them.`;
}

/**
 * Start the due hand-offs in this store and say what happened, then make
 * the day's copy if it isn't made yet. Returns the exit code. The caller
 * opens and closes the store.
 */
export async function startHandoffs(store: Store, env: NodeJS.ProcessEnv, io: Output, json: boolean, parts: StartHandoffsParts = {}): Promise<number> {
  let folder: string | null = null;
  try {
    folder = dataFolder(env);
    markHandoffsRan(folder, ranMark(env));
  } catch {
    // No data folder named: the store says so below.
  }
  let code: number;
  let held: (typeof HELD)[number] | null = null;
  try {
    const run = await startDueHandoffs(store, parts.setup ?? (() => launchSetupFrom(env)), parts.launcher ?? LAUNCHER);
    code = exitCode(run);
    if (code === FAILED) held = run.usageUnread !== null ? "usage-unread" : "failed";
    if (json) io.out(JSON.stringify(asJson(run), null, 2));
    else if (code === FAILED) io.err(words(run).join("\n"));
    else io.out(words(run).join("\n"));
  } catch (error) {
    io.err(error instanceof StoreError ? error.message : `Something went wrong: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}.`);
    code = FAILED;
    held = "failed";
  }
  // What it couldn't do, as a fixed code beside the note it left as it began (which held nothing).
  if (folder !== null && held !== null) markHandoffsRan(folder, ranMark(env), held);
  todaysCopy(store, io);
  return code;
}

/**
 * The day's copy of the tasks file (spec: "Where your tasks live"), if it
 * isn't made yet. The app makes it only while it is open, and this runs
 * every half hour whether it is or not (review M-2). It comes after the
 * hand-offs, so what they print stays first. A copy that fails says so in
 * one line on stderr and leaves the exit code alone: a 2 counts toward
 * pausing the hand-off job.
 */
function todaysCopy(store: Store, io: Output): void {
  try {
    store.makeDailyCopy();
  } catch (error) {
    const e = (error ?? {}) as { errstr?: unknown; message?: unknown };
    const why = typeof e.errstr === "string" && e.errstr ? e.errstr : String(typeof e.message === "string" ? e.message : error).split("\n")[0]!.replace(/\.$/, "");
    io.err(`Couldn't make today's copy of your tasks (${shown(why || "an unknown error")}). The next check tries again.`);
  }
}

/**
 * 0 when one started, 2 when hand-offs were due and none could be started
 * for a reason other than another start, the cap, Rex being closed or high
 * usage (a usage reading that failed is such a reason), else 1.
 */
export function exitCode(run: HandoffRun): number {
  if (run.started.length > 0) return STARTED;
  if (run.failed.length > 0) return FAILED;
  if (run.problem !== null && run.due > 0) return FAILED;
  if (run.usageUnread !== null) return FAILED;
  return NOTHING;
}

/** One plain line per thing that happened, starts first: the heartbeat shows the first line. Agents are named as the window names them (review B7-2). */
export function words(run: HandoffRun): string[] {
  const lines: string[] = [];
  for (const { task, session } of run.started) lines.push(`Started ${agentLabel(session.agent)} on ${task.ref} in Rex: ${shown(task.title)}`);
  for (const { task, message, now } of run.failed) {
    const then = now.status === "open" && now.who === null ? " It is back with you." : now.handoffAt !== null ? " It will be tried again at the next check." : "";
    const why = shown(message);
    lines.push(`Couldn't start ${task.who === null ? "an agent" : agentLabel(task.who)} on ${task.ref}: ${why}${/[.!?]$/.test(why) ? "" : "."}${then}`);
  }
  if (run.problem !== null && run.due > 0) lines.push(shown(run.problem));
  if (run.waitForUsage.length > 0) {
    const n = run.waitForUsage.length;
    const wait = n === 1 ? `${run.waitForUsage[0]!.ref} waits` : `${n} hand-offs wait`;
    if (run.usageUnread !== null) lines.push(`Couldn't read your plan's usage, so ${wait}. ${shown(run.usageUnread)} Nothing was changed.`);
    else lines.push(`${shown(run.usageHold ?? "Your plan's usage is high")}, so ${wait}. Nothing was changed.`);
  }
  if (run.waitForRex.length > 0) {
    const n = run.waitForRex.length;
    lines.push(`Rex isn't running, so ${n === 1 ? `${run.waitForRex[0]!.ref} waits` : `${n} hand-offs wait`} until it is open. Nothing was changed.`);
  }
  if (run.overCap.length > 0) {
    const n = run.overCap.length;
    lines.push(`Today's limit of ${run.cap} hand-offs is reached, so ${n === 1 ? `${run.overCap[0]!.ref} waits` : `${n} hand-offs wait`} until tomorrow.`);
  }
  for (const session of run.ended) lines.push(`Ended session ${session.ref} on T-${session.taskId}: its Rex pane was gone.`);
  if (lines.length === 0) lines.push(run.due === 0 ? "No hand-offs are due." : "Nothing was started: each due hand-off was taken by another start or called off.");
  return lines;
}

function asJson(run: HandoffRun) {
  return {
    started: run.started.map(({ task, session }) => ({ id: task.id, ref: task.ref, agent: session.agent, title: task.title, session: session.ref })),
    failed: run.failed.map(({ task, message, now }) => ({
      id: task.id,
      ref: task.ref,
      agent: task.who,
      title: task.title,
      message,
      backWithYou: now.status === "open" && now.who === null,
    })),
    waitUntilTomorrow: run.overCap.map((task) => task.ref),
    waitForRex: run.waitForRex.map((task) => task.ref),
    waitForUsage: run.waitForUsage.map((task) => task.ref),
    usageHold: run.usageHold,
    ended: run.ended.map((session) => session.ref),
    problem: run.problem,
  };
}

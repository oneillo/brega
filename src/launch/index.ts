// Starting an agent on a task, in a new tab in Rex (spec, "One click" and
// "Hand-offs"). Start in the window and the hand-offs both start sessions
// here, so both keep the same rules. Item 1 of Batch 3 builds this file; the
// lead wrote its shape first, so the hand-offs (item 2) can call it.
//
// What a start does, in order:
// 1. store.startSession: the record, the token, the task in progress. The
//    store refuses a second session on a task ("running"), a hand-off that
//    is no longer due ("not_due"), and a task waiting for your OK.
// 2. Opens a tab in Rex's session for tasks, titled with the task, never
//    taking focus, whose program runs `claude` with Remote Control on, the
//    token in its environment and passed to its connector explicitly
//    (review F7), and the task's ID, context and one instruction. A session
//    nobody watches also gets the guard (guard.ts, item 2's).
// 3. Notes where it runs (store.setSessionPlace) as soon as Rex answers
//    with its pane, before the wait for the program in it (M-26): a starter
//    that stops in that wait (Brega quits, or the half-hourly check is
//    stopped) leaves a running session with its pane, not one to be ended
//    as "never opened" and started a second time beside it. If the program
//    never takes its start file, its pane is closed and the session ended
//    with the reason in NEVER_RAN (never-ran.ts), so the window still says
//    it couldn't start.
// 4. That program watches the task: once it is no longer in progress the
//    session is ended (store.endSession), and when the program ends,
//    however it ends, the session is ended too, so a task left in progress
//    goes back (pane.ts).
// If step 2 fails, the session is ended at once as the app, with the
// reason, so the task goes back the same way. What can be checked before
// step 1 (the agent's file, claude, the pane's program) is, so a start that
// can't run changes nothing.
//
// A hand-off never works in the home folder: without a work-folder file
// naming a folder inside it (setup.ts, workFolder), it doesn't start, and
// comes back to you with the reason as a hand-off to an agent with no file
// does (below). A session you start yourself may work there.
//
// Before step 1, Rex is asked for its sessions (the tab goes in its
// "Tasks" session). If Rex can't be asked (it isn't running), nothing is
// started and nothing in the store changes, so a hand-off is still due when
// Rex is back. If Rex isn't on this Mac at all, the same, and the words say
// so and where to get it (Batch 14). Then sessions whose tab is gone are
// ended (endGoneSessions).
//
// How the token travels (call 1 of the batch): the launcher writes it in a
// start file only this user can read (startfile.ts) and gives Rex the
// file's path. The pane's program (pane.ts) takes the file, which removes
// it, and puts the token in `claude`'s environment. Where `claude` is told
// about its connector, the token is a reference to that environment
// (message.ts). So it is in no command line, no lasting file and no log.

import { execFile } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { StoreError, type Actor, type ErrorCode, type SessionRecord, type Store, type TaskId } from "../store/index.ts";
import { LIMITS } from "../store/inputs.ts";
import { agentLabel, findAgent, listAgents, PLAIN_CLAUDE } from "./agents.ts";
import { wordsFrom } from "./fence.ts";
import { claudeArgs } from "./message.ts";
import { NEVER_RAN } from "./never-ran.ts";
import { closePane, livePanes, openTab, RexError, sessions as rexSessions, showPane, firstLine, type Shown } from "./rex.ts";
import { NEEDS_WORK_FOLDER, openCommand, ownPrograms, REX_APP_ID, REX_URL, runnable, sameFolder, workFolder, type Programs } from "./setup.ts";
import { sweepStartFiles, writeStartFile, type SessionTimes } from "./startfile.ts";

export type StartResult =
  | { ok: true; session: SessionRecord }
  /**
   * `message`: plain words for you ("Writer wasn't started on T-5:
   * <reason>."). `reason`: the reason alone, when there is one, for a line
   * that names the task and agent itself (the hand-offs' notification).
   * `rexDown`: Rex couldn't be asked (it isn't running), so nothing was
   * started and nothing in the store changed. `rexMissing`: Rex isn't on
   * this Mac, so the same.
   */
  | { ok: false; code: ErrorCode | "failed"; message: string; reason?: string; rexDown?: true; rexMissing?: true };

/** What a start needs from outside the store. Tests pass stand-ins for `rex` and `claude`, and throwaway folders. */
export interface LaunchSetup {
  /** The rex command. */
  rex: string;
  /** The claude command. */
  claude: string;
  /** The data folder (the store's), passed on to the session's connector and kept out of reach of an unwatched session's shell. */
  dataFolder: string;
  /** Runs the pane's program and the connector in Node mode. Default: this program (setup.ts, ownPrograms). */
  node?: string;
  /** The pane's program (pane.ts). Default: the one shipped beside this code. */
  pane?: string;
  /** The connector. Default: the one shipped beside this code. */
  connector?: string;
  /** The program that brings Rex forward for "Show in Rex" (`open -b <Rex's ID>`). Default /usr/bin/open (setup.ts, openCommand). */
  open?: string;
  /** The agent files (agents.ts). Undefined: the default folder; null: none, plain Claude only. */
  agentsFolder?: string | null;
  /** Where a session works. Default: the folder the data folder's work-folder file names, else the home folder (setup.ts, workFolder). */
  workFolder?: string;
  /** The home folder, where a hand-off never works. Default: this user's. */
  home?: string;
  /** How long to wait for the program in the pane to start. Default 20 seconds. */
  startWaitMs?: number;
  /** Tests only: shorter times for the pane's program than SESSION_TIMES (startfile.ts). launchSetup() never sets it. */
  sessionTimes?: Partial<SessionTimes>;
}

/** A session with no place that started longer ago than this never got its tab. */
export const NO_PLACE_MS = 5 * 60_000;
/** How long a start waits for the program in its pane to take its start file. */
const START_WAIT_MS = 20_000;

const app = (why: string): Actor => ({ kind: "app", why });

/** One start at a time in this program, so two clicks can't make two "Tasks" sessions in Rex. */
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Wait until the file is gone (the pane's program took it), up to `ms`. */
async function taken(file: string, ms: number): Promise<boolean> {
  const giveUp = Date.now() + ms;
  while (existsSync(file)) {
    if (Date.now() > giveUp) return false;
    await pause(100);
  }
  return true;
}

const why = (e: unknown) => (e instanceof RexError ? e.message : firstLine(e instanceof Error ? e.message : String(e)) || "something went wrong");

/**
 * Start `agent` on the task as `actor`: you in the window (watched), or
 * the app for a hand-off (`handoff: true`, nobody watching).
 */
export function startOnTask(
  store: Store,
  setup: LaunchSetup,
  actor: Actor,
  taskId: TaskId,
  agent: string,
  options: { handoff?: boolean } = {},
): Promise<StartResult> {
  return oneAtATime(() => start(store, setup, actor, taskId, agent, options));
}

/** Rex isn't on this Mac: nothing was started, and the words say where to get it. */
export const REX_MISSING = `Rex isn't on this Mac, so nothing was started. Get it at ${REX_URL}`;

async function start(store: Store, setup: LaunchSetup, actor: Actor, taskId: TaskId, given: string, options: { handoff?: boolean }): Promise<StartResult> {
  sweepStartFiles(setup.dataFolder);
  // Not there at all, told apart from not running (Batch 14, M-6).
  if (!runnable(setup.rex)) return { ok: false, code: "failed", message: REX_MISSING, rexMissing: true };
  let known;
  try {
    known = await rexSessions(setup.rex);
  } catch (e) {
    return { ok: false, code: "failed", message: `Rex can't be reached (${why(e)}), so nothing was started. Open Rex and try again.`, rexDown: true };
  }
  await endGoneSessions(store, setup).catch(() => []);

  // Before the record, so a start that can't run changes nothing (review
  // F7): a scheduled hand-off isn't lost to a stale pick in the window. A
  // hand-off to an agent with no file still makes its record, so its tries
  // count and it comes back to you with the reason, as the store's rules
  // say, rather than failing at every check.
  // The agent by its own name, whatever the capitals it was given in: a task
  // that holds "Writer" starts the writer (Batch 7, R-2).
  const found = given.toLowerCase() === PLAIN_CLAUDE ? PLAIN_CLAUDE : (findAgent(given, listAgents(setup.agentsFolder))?.name ?? null);
  const agent = found ?? given;
  const notStarted = (reason: string): StartResult => ({ ok: false, code: "failed", message: `${agentLabel(agent)} wasn't started on T-${taskId}: ${reason}.`, reason });
  const noAgent = found === null;
  const home = setup.home ?? homedir();
  const folder = setup.workFolder ?? workFolder(setup.dataFolder, home);
  // Named as the window names it, in the reason too (review B7-2).
  if (noAgent && !options.handoff) return notStarted(`there is no agent called ${agentLabel(agent)} on this Mac`);
  if (!runnable(setup.claude)) return notStarted("Claude Code isn't installed (no claude command found)");
  let programs: Programs;
  try {
    const own = setup.node && setup.pane && setup.connector ? null : ownPrograms();
    programs = { node: setup.node ?? own!.node, pane: setup.pane ?? own!.pane, connector: setup.connector ?? own!.connector };
  } catch (e) {
    return notStarted(why(e).replace(/\.$/, ""));
  }

  // 1. The record, the token, the task in progress.
  let started;
  try {
    started = store.startSession(actor, taskId, agent, { handoff: options.handoff === true });
  } catch (e) {
    if (e instanceof StoreError) return { ok: false, code: e.code, message: e.message };
    throw e;
  }
  const { session, token } = started;
  const label = agentLabel(session.agent);
  let file: string | null = null;
  const fail = (reason: string): StartResult => {
    if (file) rmSync(file, { force: true });
    try {
      store.endSession(app(reason), session.id);
    } catch {
      // Ended already.
    }
    return { ok: false, code: "failed", message: `${label} wasn't started on T-${taskId}: ${reason}.`, reason };
  };

  try {
    // 2. The tab in Rex, and the program in it.
    if (noAgent) return fail(`there is no agent called ${label} on this Mac`);
    // Nobody watches it, so never in the home folder: its tries count, as above.
    if (options.handoff && sameFolder(folder, home)) return fail(NEEDS_WORK_FOLDER);
    const task = store.getTask(actor, taskId);
    const trail = store.trail(actor, taskId);
    const args = claudeArgs(task, trail, session, programs, setup.dataFolder, folder, wordsFrom(store, actor, taskId), setup.agentsFolder);
    file = writeStartFile({ session: session.id, token, dataFolder: setup.dataFolder, claude: setup.claude, args, ...(setup.sessionTimes ? { times: setup.sessionTimes } : {}) });
    const run = ["/usr/bin/env", "ELECTRON_RUN_AS_NODE=1", programs.node, programs.pane, file];
    let pane: string;
    try {
      pane = await openTab(setup.rex, known, task.title, folder, run);
    } catch (e) {
      return fail(`Rex couldn't open a tab for it (${why(e)})`);
    }

    // 3. Where it runs, at once (M-26). It may have ended already (an
    // agent that stopped at once), and then there is nothing to note.
    try {
      store.setSessionPlace(actor.kind === "you" || actor.kind === "app" ? actor : app("noting where a session runs"), session.id, pane);
    } catch {
      // Ended already.
    }

    if (!(await taken(file, setup.startWaitMs ?? START_WAIT_MS))) {
      await closePane(setup.rex, pane);
      const seconds = Math.max(1, Math.round((setup.startWaitMs ?? START_WAIT_MS) / 1000));
      return fail(`${NEVER_RAN} within ${seconds} ${seconds === 1 ? "second" : "seconds"}`);
    }
    // 4 is the pane's program's (pane.ts).
    const now = store.sessions(app("reading a session"), { taskId: session.taskId, limit: LIMITS.listMax }).find((s) => s.id === session.id);
    return { ok: true, session: now ?? session };
  } catch (e) {
    if (e instanceof StoreError) return fail(e.message.replace(/\.$/, ""));
    return fail(why(e));
  }
}

/**
 * End, as the app, every live session whose Rex pane is gone (a power cut,
 * a crash): its task goes back as the store's endSession says. Returns the
 * sessions it ended. Start and the hand-offs call it first, so a session
 * that never ended doesn't block its task for good.
 *
 * Gone means: Rex no longer has its pane, or it has no pane noted and
 * started more than NO_PLACE_MS ago (its start never got that far). If Rex
 * can't be asked (it isn't running), nothing is ended.
 */
export async function endGoneSessions(store: Store, setup: LaunchSetup): Promise<SessionRecord[]> {
  sweepStartFiles(setup.dataFolder);
  const asApp = app("checking for gone sessions");
  // The sessions first, then Rex's panes: a pane noted before this read was
  // made before Rex is asked, so it is in Rex's answer unless it is gone.
  const live = store.sessions(asApp, { live: true, limit: LIMITS.listMax });
  if (live.length === 0) return [];
  const panes = await livePanes(setup.rex);
  if (panes === null) return [];
  const now = new Date(store.now()).getTime();
  const ended: SessionRecord[] = [];
  for (const session of live) {
    let reason: string | null = null;
    if (session.place !== null && !panes.has(session.place)) reason = "its tab in Rex is gone";
    else if (session.place === null && now - new Date(session.startedAt).getTime() > NO_PLACE_MS) reason = "its tab in Rex never opened";
    if (reason === null) continue;
    try {
      ended.push(store.endSession(app(reason), session.id));
    } catch {
      // Ended meanwhile.
    }
  }
  return ended;
}

/**
 * Bring a live session's tab forward in Rex, because you asked (Show in
 * Rex): the one time the app brings Rex to the front.
 */
export async function showInRex(store: Store, setup: Pick<LaunchSetup, "rex" | "open">, actor: Actor, sessionId: number): Promise<{ ok: true } | { ok: false; code: ErrorCode | "failed"; message: string }> {
  const session = store.sessions(actor, { limit: LIMITS.listMax }).find((s) => s.id === sessionId);
  if (!session) return { ok: false, code: "not_found", message: "That session isn't there." };
  if (session.endedAt !== null) return { ok: false, code: "failed", message: `Session ${session.ref} has ended.` };
  if (session.place === null) return { ok: false, code: "failed", message: `Session ${session.ref} hasn't opened in Rex yet.` };
  let shown: Shown;
  try {
    shown = await showPane(setup.rex, session.place);
  } catch (e) {
    return { ok: false, code: "failed", message: `Couldn't find its tab in Rex (${why(e)}).` };
  }
  // Rex itself, to the front.
  let opener: string;
  try {
    opener = setup.open ?? openCommand();
  } catch (e) {
    return { ok: false, code: "failed", message: why(e) };
  }
  await new Promise<void>((resolve) => {
    execFile(opener, ["-b", REX_APP_ID], { timeout: 10_000 }, () => resolve());
  });
  if (shown.switched) return { ok: true };
  let label: string | null = null;
  try {
    label = (await rexSessions(setup.rex)).find((s) => s.id === shown.session)?.label || null;
  } catch {
    // Said without the session's name.
  }
  return { ok: false, code: "failed", message: notSwitchedWords(shown, label) };
}

/** How Show in Rex's words start when Rex came forward but its window stayed on another tab. */
export const NOT_SWITCHED = "Rex is in front, but it stayed on the tab you were in.";

/**
 * What Show in Rex says when Rex came forward but its window didn't switch:
 * which tab to click, by name and place, and, when Rex's Remote Control
 * setting is what stopped it, how to let Brega switch it next time.
 */
export function notSwitchedWords(shown: Extract<Shown, { switched: false }>, sessionLabel: string | null): string {
  const where = sessionLabel ? `in Rex's "${sessionLabel}" session` : "in its Rex session";
  const tab = shown.tab === null ? "" : shown.tab.name ? ` This task's tab is "${shown.tab.name}", tab ${shown.tab.position} ${where}.` : ` This task's tab is tab ${shown.tab.position} ${where}.`;
  if (shown.appOff) return `${NOT_SWITCHED}${tab} To have Brega switch to it for you, turn on Remote Control in Rex's Settings.`;
  return `${NOT_SWITCHED}${tab} Rex said: ${shown.why}.`;
}

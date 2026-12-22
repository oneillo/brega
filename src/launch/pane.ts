// The program in a started session's Rex pane. Rex runs it with one
// argument, the path of a start file (startfile.ts), on the app's own
// program in Node mode (Node in the repo), so a Mac with only the app works.
//
// It takes the start file (reading it removes it), reads the session's
// record (whether anyone watches it, whether it is a hand-off), then runs
// `claude` with the arguments the launcher chose and the session's token in
// its environment, so the token is never on a command line.
//
// While `claude` runs, it looks at the session's task every few seconds
// (review F3). `claude` is interactive: when its agent has finished, it
// waits at its prompt. So once the task is no longer in progress (done,
// dropped, handed back, or handed to another agent), the session's record
// is ended at once, so the window, Start and later hand-offs see the
// session over. Then:
// - a session nobody watches has `claude` stopped 10 minutes later, so its
//   pane closes by itself once the end could be read on the phone (as the
//   heartbeat does for its attended runs);
// - a session you watch is left for you to close.
// A hand-off session also has a time limit (2 hours): past it, its record is
// ended with the task unfinished, so the store's try-again and back-to-you
// rules apply, and `claude` is stopped.
//
// When `claude` ends, or the pane is closed (the terminal hangs up), or it is
// told to stop, it ends the session as the session itself
// (store.endSession): a task still in progress then goes back, as the store
// says.
//
// Control-C in the pane is for `claude`, not this program.

import { spawn, type ChildProcess } from "node:child_process";
import { DATA_DIR } from "../refused-settings.ts";
import { actorFromEnvironment } from "../store/actor.ts";
import { databaseFile, openStore, SESSION_TOKEN_ENV, AGENT_MARK_ENV, type SessionRecord, type Store } from "../store/index.ts";
import { passOn } from "../test-settings.ts";
import { SESSION_TIMES, span, takeStartFile, StartFileError, type SessionTimes, type StartFile } from "./startfile.ts";

const FAILED = 2;
const say = (text: string) => process.stderr.write(`${text}\n`);
/** How long `claude` has to stop when asked, before it is made to. */
const STOP_WAIT_MS = 5_000;

/** The store, opened once for the session's whole run, or null if the tasks file can't be reached. */
function openSessionStore(start: StartFile): Store | null {
  try {
    return openStore(databaseFile(start.dataFolder));
  } catch {
    return null;
  }
}

/** The session, as itself. Throws once it has ended (its token is refused then). */
const asItself = (store: Store, start: StartFile) => actorFromEnvironment(store, "command line", { [SESSION_TOKEN_ENV]: start.token });

/** End the session as itself. Ending it twice changes nothing; one ended already (its pane was found gone) is left. */
function endSession(store: Store | null, start: StartFile): void {
  const own = store ?? openSessionStore(start);
  if (!own) return; // The app's check of gone sessions ends it later.
  try {
    own.endSession(asItself(own, start), start.session);
  } catch {
    // Ended already.
  } finally {
    if (own !== store) own.close();
  }
}

/** The session's record, if the tasks file can be read. */
function recordOf(store: Store | null, start: StartFile): SessionRecord | null {
  try {
    return store?.sessionByToken(start.token) ?? null;
  } catch {
    return null;
  }
}

/** Whether the session's task is still in progress ("working"), is no longer ("over"), or its record has ended ("ended"). Null if it can't be told now. */
function look(store: Store, start: StartFile, taskId: number): "working" | "over" | "ended" | null {
  let actor;
  try {
    actor = asItself(store, start);
  } catch {
    return recordOf(store, start)?.endedAt ? "ended" : null;
  }
  try {
    return store.getTask(actor, taskId).status === "in_progress" ? "working" : "over";
  } catch {
    return null;
  }
}

/**
 * An "@path" in a message is read by Claude Code as "put this file in". With
 * this set to 1 it isn't: Claude gets the path as words, with a note to read
 * it with its file tools (Claude Code's env-vars page, read 2026-11-12;
 * v2.1.299 or later, and earlier ones ignore it). So a task's text never
 * pulls a file in by itself, in any session the app starts.
 */
const NO_FILE_MENTIONS = "CLAUDE_CODE_DISABLE_FILE_MENTIONS";

/** The environment claude gets: this program's, without Node mode, with the session's token, a test's data folder, and no file pulled in by an @. */
function claudeEnv(start: StartFile): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  // The data folder's setting goes too: one left in Rex's environment would stop the session's connector (refused-settings.ts).
  for (const name of ["ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", AGENT_MARK_ENV, DATA_DIR]) delete env[name];
  Object.assign(env, passOn({ dataDir: start.dataFolder }));
  env[SESSION_TOKEN_ENV] = start.token;
  env[NO_FILE_MENTIONS] = "1";
  return env;
}

function main(): void {
  let start: StartFile;
  try {
    start = takeStartFile(process.argv[2] ?? "");
  } catch (e) {
    say(e instanceof StartFileError ? `Nothing was started. ${e.message}` : "Nothing was started. The start file couldn't be read.");
    process.exitCode = FAILED;
    return;
  }
  const times: SessionTimes = { ...SESSION_TIMES, ...start.times };
  const store = openSessionStore(start);
  const record = recordOf(store, start);
  if (record?.endedAt) {
    say("Nothing was started. This session was ended before it could start.");
    store?.close();
    process.exitCode = FAILED;
    return;
  }

  let finished = false;
  /** The session's record has ended: the task is no longer in progress, its time is up, or the app ended it. */
  let ended = false;
  /** This program asked claude to stop: its end is no failure. */
  let stopping = false;
  const timers: NodeJS.Timeout[] = [];
  let child: ChildProcess;

  const finish = (code: number) => {
    if (finished) return;
    finished = true;
    for (const timer of timers) clearTimeout(timer);
    endSession(store, start);
    store?.close();
    process.exit(stopping ? 0 : code);
  };

  const stopClaude = () => {
    if (stopping || finished) return;
    stopping = true;
    try {
      child.kill("SIGTERM");
    } catch {
      // Gone already.
    }
    timers.push(
      setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // Gone already.
        }
      }, STOP_WAIT_MS),
    );
  };

  /** The record has ended: nothing more to watch. One nobody watches closes after the grace. */
  const over = () => {
    ended = true;
    for (const timer of timers) clearTimeout(timer);
    if (record && !record.attended) timers.push(setTimeout(stopClaude, times.graceMs));
  };

  process.on("SIGINT", () => undefined);
  child = spawn(start.claude, start.args, { stdio: "inherit", env: claudeEnv(start) });
  child.on("error", () => {
    say("Claude Code couldn't be started, so the task goes back.");
    finish(FAILED);
  });
  child.on("exit", (code, signal) => finish(code ?? (signal === "SIGHUP" ? 129 : FAILED)));
  // The pane closed (hang-up), or something asked this program to stop.
  for (const [signal, code] of [["SIGHUP", 129], ["SIGTERM", 143]] as const) {
    process.on(signal, () => {
      try {
        if (child.exitCode === null && child.signalCode === null) child.kill(signal);
      } catch {
        // Gone already.
      }
      finish(code);
    });
  }

  if (!store || !record) return; // Nothing to watch it with: it ends when claude does.
  const check = setInterval(() => {
    if (ended || finished) return clearInterval(check);
    const now = look(store, start, record.taskId);
    if (now === "over") endSession(store, start);
    if (now === "over" || now === "ended") {
      clearInterval(check);
      over();
    }
  }, times.checkMs);
  timers.push(check);
  if (record.handoff) {
    timers.push(
      setTimeout(() => {
        if (!ended) {
          try {
            store.endSession({ kind: "app", why: `it reached its time limit of ${span(times.limitMs)}` }, start.session);
          } catch {
            // Ended meanwhile.
          }
          ended = true;
        }
        stopClaude();
      }, times.limitMs),
    );
  }
}

main();

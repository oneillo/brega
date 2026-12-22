// The connector: an MCP server an agent session runs over stdin and stdout,
// one JSON message per line. Each session runs its own copy. It listens on
// nothing else: no port, no socket.
//
// Who is calling is worked out for every call from this program's
// environment, which whoever started the session set: a session the app
// started carries its token (TASKS_SESSION_TOKEN), and one with no token is a
// session the person started themselves, unless whatever started it marked it
// as one nobody watches (TASKS_NOBODY_WATCHING, set to anything, even
// empty): then it can't write to
// Reminders. No argument takes part. For
// reminders, "the same session" is worked out the same way: a session the
// person started is known by a random key this program makes when it starts
// and keeps in memory (never written, never an argument), so a connector
// started again is a new session.
//
// Only node: built-ins, no top-level await, and no file is found through
// import.meta.url, so the app can run it on its own Node: the build bundles
// it as dist/connector.cjs, which runs with ELECTRON_RUN_AS_NODE=1.
//
// Run: node src/connector/main.ts

import { dirname } from "node:path";
import { createInterface } from "node:readline";
import { APP_NAME } from "../name.ts";
import { refusedFolder } from "../refused-settings.ts";
import { openBridge } from "../reminders/bridge.ts";
import { RemindersError } from "../reminders/types.ts";
import { actorFromEnvironment } from "../store/actor.ts";
import { openDefaultStore, StoreError, type Store } from "../store/index.ts";
import { NOBODY_WATCHING_ENV } from "../store/types.ts";
import { newOwnSessionKey } from "../store/reminders.ts";
import { handleLine, type ToolOutcome } from "./protocol.ts";
import { runTool, type Caller } from "./tools.ts";

const log = (text: string) => process.stderr.write(`${APP_NAME.toLowerCase()} connector: ${text}\n`);

// Told to use another data folder, which the app people install doesn't take:
// it ends here with one plain line, or it would act on the real tasks.
const refused = refusedFolder(process.env);
if (refused !== null) {
  log(refused);
  process.exit(2);
}

/** Opened at the first tool call, kept open, closed when the session ends. */
let store: Store | null = null;

/** This program's own key, for "the same session" when the person started it. */
const ownKey = newOwnSessionKey();

function open(): Caller {
  store ??= openDefaultStore(process.env);
  return {
    store,
    actor: actorFromEnvironment(store, "connector", process.env),
    reminders: () => openBridge(dirname(store!.file), process.env),
    ownKey,
    // Set at all is the mark, even empty: it only takes away (Batch 37, B37-S1).
    nobodyWatching: process.env[NOBODY_WATCHING_ENV] !== undefined,
  };
}

async function callTool(name: string, args: unknown): Promise<ToolOutcome> {
  try {
    return { text: await runTool(name, args, open), isError: false };
  } catch (err) {
    if (err instanceof StoreError || err instanceof RemindersError) return { text: err.message, isError: true };
    log(`${name} failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    const why = err instanceof Error ? err.message : String(err);
    return { text: `${APP_NAME} couldn't do that: ${why}`, isError: true };
  }
}

function stop(): void {
  store?.close();
  store = null;
}

// If the session goes away mid-answer, there is no one left to answer.
process.stdout.on("error", () => {
  stop();
  process.exit(0);
});
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    stop();
    process.exit(0);
  });
}

// One line at a time, answered in the order they came: a reminder's call
// waits on Reminders, and the next line waits for it.
let queue: Promise<void> = Promise.resolve();
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on("line", (line) => {
  if (!line.trim()) return;
  queue = queue.then(async () => {
    const answer = await handleLine(line, callTool);
    if (answer !== null) process.stdout.write(JSON.stringify(answer) + "\n");
  });
});
// When the session closes its end, the connector ends: once the lines it
// has are answered, the store is closed, and the program exits once its
// last answers are out.
lines.on("close", () => void queue.then(stop));

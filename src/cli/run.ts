// The command line's work: read the command, open the store once, act as
// whoever the environment says is calling, print the answer, close the store.
//
// Exit codes (the heartbeat relies on them):
//   0  it worked; for handoffs-due, at least one hand-off is due
//   1  only from handoffs-due: none is due; from start-handoffs: none started
//   2  anything that went wrong: a bad command, a missing task, a refusal,
//      a busy or broken file. One plain line on stderr says what.

import { agentHere, agentsFolder } from "../launch/agents.ts";
import { actorFromEnvironment } from "../store/actor.ts";
import { STATUSES, StoreError, databaseFile, dataFolder, openDefaultStore, timeGroup, today, type Actor, type Store, type Task } from "../store/index.ts";
import { howMany, LIMITS } from "../store/inputs.ts";
import { APP_NAME, COMMAND } from "../name.ts";
import { refusedFolder } from "../refused-settings.ts";
import { nextMade } from "../store/repeat.ts";
import { UsageError, parseCommand, type Command } from "./args.ts";
import { doctor } from "./doctor.ts";
import { handoffsRefusal, startHandoffs } from "./handoffs.ts";
import { stepAside } from "../launch/own-scheduler.ts";
import { markHandoffsRan, ranMark } from "../launch/scheduler.ts";
import { listLines, shown, taskDetail } from "./words.ts";

export const WORKED = 0;
export const NONE_DUE = 1;
export const FAILED = 2;

/** Where the answer goes. Each call is one or more whole lines. */
export interface Output {
  out(text: string): void;
  err(text: string): void;
}

/** The most tasks one list shows. Past it, the list says so. */
const LIST_LIMIT = 200;

/** The exit code. start-handoffs waits for the agents it starts to open in Rex, so it answers later. */
export function run(argv: string[], env: NodeJS.ProcessEnv, io: Output): number | Promise<number> {
  let command: Command;
  try {
    command = parseCommand(argv);
  } catch (error) {
    io.err(problem(error));
    return FAILED;
  }
  if (command.name === "help") {
    io.out(helpText());
    return WORKED;
  }
  // A trial run pointed at another data folder, which the app people install doesn't take: it stops, or it would act on the real tasks.
  const elsewhere = refusedFolder(env);
  if (elsewhere !== null) {
    io.err(elsewhere);
    return FAILED;
  }
  // Before the store is opened: a file that won't open is one of the things it reports.
  if (command.name === "doctor") return doctor(env, io, command.json);
  // A session the app started is refused before the file is opened.
  const refused = command.name === "start-handoffs" ? handoffsRefusal(env) : null;
  if (refused) {
    io.err(refused);
    return FAILED;
  }
  // A run of Brega's own scheduler while the heartbeat's job starts them: it exits at once, with nothing started (Batch 38).
  const aside = command.name === "start-handoffs" ? stepAside(env) : null;
  if (aside) {
    if (command.json) io.out(JSON.stringify({ steppedAside: aside }, null, 2));
    else io.out(aside);
    return NONE_DUE;
  }

  let store: Store;
  try {
    store = openDefaultStore(env);
  } catch (error) {
    io.err(error instanceof StoreError ? error.message : cantOpen(error, env));
    // A hand-off check that couldn't open the file still leaves its note with
    // the fixed "failed" code, never the error's words, so Settings and doctor
    // say the last check failed (handoffs.ts, exit code 2; Batch 40, B40-6).
    if (command.name === "start-handoffs") {
      try {
        markHandoffsRan(dataFolder(env), ranMark(env), "failed");
      } catch {
        // No data folder named: there is nowhere to leave it.
      }
    }
    return FAILED;
  }
  if (command.name === "start-handoffs") {
    // It acts as the app, whoever runs it, and closes the store when it is done.
    const open = store;
    return startHandoffs(open, env, io, command.json).finally(() => open.close());
  }
  try {
    // Who is calling comes from the environment only: no token means you, or an agent in a session you started if Claude Code ran this.
    const actor = actorFromEnvironment(store, "command line", env);
    return carryOut(store, actor, command, io, env);
  } catch (error) {
    io.err(problem(error));
    return FAILED;
  } finally {
    store.close();
  }
}

function carryOut(store: Store, actor: Actor, command: Exclude<Command, { name: "help" | "doctor" | "start-handoffs" }>, io: Output, env: NodeJS.ProcessEnv): number {
  const json = (value: unknown): number => {
    io.out(JSON.stringify(value, null, 2));
    return WORKED;
  };

  switch (command.name) {
    case "list": {
      // In the window's order, under its groups, cut after ordering. As many
      // as the store reads at once, to say how many there are.
      const found = store.listTasks(actor, {
        status: command.all ? [...STATUSES] : undefined,
        text: command.search ?? undefined,
        deferred: command.deferred,
        order: "list",
        limit: LIMITS.listMax,
      });
      const day = today(new Date(store.now()));
      const tasks = found.slice(0, LIST_LIMIT);
      if (command.json) return json(tasks.map((task) => ({ ...task, group: timeGroup(task, day) })));
      if (tasks.length === 0) {
        io.out(command.search ? "No tasks match." : command.all ? "No tasks yet." : "No open tasks.");
        return WORKED;
      }
      io.out(listLines(tasks, day).join("\n"));
      if (found.length > LIST_LIMIT) io.out(`\nThat is the first ${LIST_LIMIT} of ${howMany(found.length)}. Narrow it with --search.`);
      return WORKED;
    }

    case "show": {
      const task = store.getTask(actor, command.id);
      const trail = store.trail(actor, command.id);
      if (command.json) return json({ ...task, trail });
      io.out(taskDetail(task, trail, today(new Date(store.now()))).join("\n"));
      return WORKED;
    }

    case "add": {
      const task = store.addTask(actor, {
        title: command.title,
        notes: command.notes ?? undefined,
        deferUntil: command.deferUntil,
        due: command.due,
        repeat: command.repeat,
        // An agent on this Mac, by its own name, whatever its capitals here (Batch 7, R-2).
        suggestedAgent: command.suggestedAgent === null ? null : agentHere(command.suggestedAgent, agentsFolder(env)),
      });
      if (command.json) return json(task);
      io.out(`Added ${task.ref}: ${shown(task.title)}`);
      if (task.waitingForOk) io.out("It waits for your OK in the window before any agent can start on it.");
      return WORKED;
    }

    case "done": {
      const task = store.finishTask(actor, command.id, command.note ?? undefined);
      if (command.json) return json(task);
      io.out(`Done: ${task.ref} ${shown(task.title)}`);
      const next = task.repeat === null ? null : nextMade(task, store.trail(actor, task.id));
      if (next !== null) io.out(next);
      return WORKED;
    }

    case "drop": {
      const task = store.dropTask(actor, command.id, command.note ?? undefined);
      if (command.json) return json(task);
      io.out(`Dropped ${task.ref} ${shown(task.title)}. "${COMMAND} restore ${task.ref}" brings it back.`);
      return WORKED;
    }

    case "restore": {
      const task = store.restoreTask(actor, command.id);
      if (command.json) return json(task);
      io.out(`Brought back ${task.ref} ${shown(task.title)}`);
      return WORKED;
    }

    case "handoffs-due": {
      const due = store.handoffsDue(actor);
      if (command.json) {
        // The task as the store gives it, with "agent" (its who) next to the parts a program needs first.
        json(due.map(({ id, ref, title, handoffAt, ...rest }) => ({ id, ref, agent: rest.who, title, handoffAt, ...rest })));
      } else if (due.length === 0) {
        io.out("No hand-offs are due.");
      } else {
        io.out(handoffLines(due).join("\n"));
      }
      return due.length > 0 ? WORKED : NONE_DUE;
    }
  }
}

/** One line per due hand-off: the ID, the agent, the title. */
function handoffLines(tasks: Task[]): string[] {
  const refWidth = Math.max(...tasks.map((t) => t.ref.length));
  const agentWidth = Math.max(...tasks.map((t) => (t.who ?? "").length));
  return tasks.map((t) => `${t.ref.padEnd(refWidth)}  ${(t.who ?? "").padEnd(agentWidth)}  ${shown(t.title)}`);
}

/** One plain line for anything that went wrong after the file was open. */
export function problem(error: unknown): string {
  if (error instanceof UsageError || error instanceof StoreError) return error.message;
  return `Something went wrong: ${reason(error)}.`;
}

/** One plain line for a database that couldn't be opened. */
function cantOpen(error: unknown, env: NodeJS.ProcessEnv): string {
  let where = "";
  try {
    where = ` at ${databaseFile(dataFolder(env))}`;
  } catch {
    // The folder itself is the problem; the reason says so.
  }
  return `Couldn't open your tasks${where}: ${reason(error)}.`;
}

/** The cause in a few plain words, without error codes or stack traces. */
function reason(error: unknown): string {
  const e = (error ?? {}) as { code?: unknown; errstr?: unknown; message?: unknown };
  // SQLite's own short description, e.g. "file is not a database".
  if (typeof e.errstr === "string" && e.errstr) return e.errstr;
  const byCode: Record<string, string> = {
    EACCES: "this user isn't allowed to use it",
    EPERM: "this user isn't allowed to use it",
    ENOTDIR: "a file is in the way of its folder",
    EEXIST: "a file is in the way of its folder",
    EISDIR: "a folder is in the way of the file",
    ENOENT: "it isn't there",
    EROFS: "the disk is read-only",
    ENOSPC: "the disk is full",
  };
  if (typeof e.code === "string" && byCode[e.code]) return byCode[e.code]!;
  const message = typeof e.message === "string" ? e.message : String(error);
  // The first line only, without a leading code such as "ENOENT: ".
  return message.split("\n")[0]!.replace(/^[A-Z_]{3,}: /, "").replace(/\.$/, "") || "an unknown error";
}

export function helpText(): string {
  const rows: [string, string][] = [
    [`${COMMAND} list`, "Your open tasks: past due, today, tomorrow, upcoming, no date."],
    ["    --deferred", "Also the ones deferred to a later day."],
    ["    --all", "Also the done and dropped ones."],
    ["    --search <words>", "Only tasks with these words in the title or notes."],
    [`${COMMAND} show <task>`, "Everything about a task, and its trail."],
    [`${COMMAND} add <title>`, "Add a task. Prints its ID."],
    ["    --notes <text>", "Its notes."],
    ["    --defer <day>", "Hide it from your list until this day."],
    ["    --due <day>", "Its deadline."],
    ["    --repeat <how often>", 'daily, weekly, monthly, yearly, "every 2 weeks", "weekly on mon,thu".'],
    ["    --suggest <agent>", "The agent on this Mac that fits it, offered first when you start one."],
    [`${COMMAND} done <task>`, "Mark it done."],
    ["    --note <text>", "What was done."],
    [`${COMMAND} drop <task>`, "Drop it. You can bring it back."],
    ["    --note <text>", "Why."],
    [`${COMMAND} restore <task>`, "Bring back a done or dropped task."],
    [`${COMMAND} handoffs-due`, "Hand-offs whose time has come."],
    [`${COMMAND} start-handoffs`, "Start them, each in Rex. Something must run this on a schedule, such as a launchd job."],
    [`${COMMAND} doctor`, "Check that the app, your tasks and their daily copies, the connector and this command are in order."],
    [`${COMMAND} help`, "This help."],
  ];
  const width = Math.max(...rows.map(([left]) => left.length)) + 3;
  return [
    `${APP_NAME}: your to-do list, from the command line.`,
    "",
    ...rows.map(([left, right]) => `  ${left.padEnd(width)}${right}`),
    "",
    "  <task> is a task's ID: T-12, t-12 or 12.",
    "  <day> is a date like 2026-12-01, or words like today, fri, \"in 3 days\" or \"nov 20\".",
    "  Add --json to any command to get JSON, for programs.",
    "",
    "Exit codes: 0 it worked, 1 no hand-off is due (handoffs-due) or none started (start-handoffs),",
    "2 something went wrong (one line on stderr says what), or doctor found a part not in order.",
  ].join("\n");
}

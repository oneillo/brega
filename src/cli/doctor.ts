// `tasks doctor`: whether the app, your tasks file, its daily copies, the
// connector, this command, hand-offs' scheduler and Reminders are in order,
// one plain line each, and what to do about a part that isn't. Exit 0 when
// all seven are in order,
// 2 when not (never 1, which means "no hand-off is due").
//
// It looks: it changes nothing, except that opening your tasks file brings an
// older one up to date (as the app and the command do), and it never reads a
// task. It runs the installed app's connector once (a handshake) and its
// command once (help), and asks Claude Code what it has registered
// (`claude mcp get`, which also tries the connector). For Reminders it reads
// Brega's access without asking, and only when a list is set in Settings; it
// never names your lists, since agents run this command too. For hand-offs it
// says who starts them on this Mac (src/launch/own-scheduler.ts); only
// Brega's own launch agent whose app is gone is not in order.

import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, lstatSync, readdirSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { APP_ID, APP_NAME, COMMAND, CONNECTOR } from "../name.ts";
import { DEFAULT_KEEP, rankedCopies } from "../store/copies.ts";
import { copiesFolder, databaseFile, dataFolder, openStore, StoreError, today } from "../store/index.ts";
import { BEFORE_UPDATE_COPY, CURRENT_VERSION, DEFAULT_BUSY_TIMEOUT_MS, fileVersion, sealedFile } from "../store/db.ts";
import { shortDay } from "../store/repeat.ts";
import { claudeCommand, commandLink, installedApp, PlaceError, plainEnv, tilde, type AppParts } from "../install/places.ts";
import { claudePlaces } from "../launch/setup.ts";
import { connectorOwner, REMOVE_IT, whoseWords } from "../install/connector-owner.ts";
import { openBridge } from "../reminders/bridge.ts";
import { readChosenLists, RemindersError, type Access, type RemindersBridge } from "../reminders/types.ts";
import { ACCESS_AGAIN, SCHEDULER_WORDS } from "../window/settings.ts";
import { heartbeatRunsHandoffs, ownAppCommand, ownCommand, ownFile, otherRanLately } from "../launch/own-scheduler.ts";
import { handoffsHeld, handoffsStarter } from "../launch/scheduler.ts";
import { SEALED_ADVICE } from "../test-settings.ts";

/** Whether two paths name the same file, links and `..` followed. */
function sameFile(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

export interface Part {
  part: "app" | "tasks" | "copies" | "connector" | "command" | "scheduler" | "reminders";
  inOrder: boolean;
  says: string;
}

const LABELS: Record<Part["part"], string> = {
  app: "The app",
  tasks: "Your tasks",
  copies: "Daily copies",
  connector: "The connector",
  command: "The command",
  scheduler: "Hand-offs",
  reminders: "Reminders",
};

/** How long a program doctor runs gets before it counts as not answering. */
const WAIT_MS = 60_000;

/** The cause in a few plain words. */
function reason(error: unknown): string {
  if (error instanceof StoreError) return error.message.replace(/\.$/, "");
  const e = (error ?? {}) as { errstr?: unknown; message?: unknown };
  if (typeof e.errstr === "string" && e.errstr) return e.errstr;
  const message = typeof e.message === "string" ? e.message : String(error);
  return message.split("\n")[0]!.replace(/^[A-Z_]{3,}: /, "").replace(/\.$/, "") || "an unknown error";
}

/** The first line a program printed. */
function firstLine(ran: { stdout?: string | null; stderr?: string | null; error?: Error }): string {
  const text = ran.error?.message ?? (ran.stderr?.trim() || ran.stdout?.trim() || "no reason given");
  return text.split("\n")[0]!.replace(/\.$/, "");
}

const fixWith = (app: AppParts) => `Run setup to fix it: ${tilde(app.setup)}`;

function readInfo(app: AppParts): Record<string, unknown> | null {
  const ran = spawnSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", app.infoPlist], { encoding: "utf8" });
  if (ran.status !== 0) return null;
  try {
    return JSON.parse(ran.stdout) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** The places doctor checks, worked out before any check runs. */
interface Places {
  app: AppParts;
  link: string;
  claude: string | null;
}

function checkApp({ app }: Places): Omit<Part, "part"> {
  const where = tilde(dirname(app.app));
  if (!existsSync(app.app)) return { inOrder: false, says: `${APP_NAME} isn't in ${where}. Install it.` };
  const info = readInfo(app);
  if (!info) return { inOrder: false, says: `${tilde(app.app)} can't be read as an app. Install ${APP_NAME} again.` };
  if (info.CFBundleIdentifier !== APP_ID) {
    return { inOrder: false, says: `${tilde(app.app)} is another app (its ID is ${String(info.CFBundleIdentifier)}). Install ${APP_NAME} again.` };
  }
  const missing = [app.binary, app.command, app.setup, app.cli, app.connector].filter((file) => !existsSync(file));
  if (missing.length > 0) {
    return { inOrder: false, says: `${APP_NAME} is missing some of its own files (${missing.map((f) => basename(f)).join(", ")}). Install it again.` };
  }
  const signed = spawnSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", app.app], { encoding: "utf8" });
  if (signed.status !== 0) {
    return { inOrder: false, says: `${APP_NAME}'s signature is broken, so the Mac may refuse to open it. Install it again.` };
  }
  const built = typeof info.BuildCommit === "string" ? `, built from ${info.BuildCommit},` : "";
  return { inOrder: true, says: `${APP_NAME} ${String(info.CFBundleShortVersionString)}${built} is in ${where}.` };
}

export function checkTasks(_: Places, env: NodeJS.ProcessEnv): Omit<Part, "part"> {
  const folder = dataFolder(env);
  const file = databaseFile(folder);
  if (!existsSync(file)) return { inOrder: true, says: `None yet. The file is made at ${tilde(file)} the first time the app or the ${COMMAND} command opens it.` };
  if (sealedFile(file)) {
    return {
      inOrder: false,
      says: `The file at ${tilde(file)} is from before your tasks moved to a new folder, sealed so nothing more is written there. ${SEALED_ADVICE}`,
    };
  }
  try {
    const store = openStore(file);
    try {
      store.dataVersion();
    } finally {
      store.close();
    }
  } catch (error) {
    const copies = copiesFolder(folder);
    // Only a folder is named as the copies' place: when `copies` is a file, the reason above already says so (R-4).
    const help = isFolder(copies) ? ` Its daily copies are in ${tilde(copies)}.` : "";
    return { inOrder: false, says: `The file at ${tilde(file)} can't be opened: ${reason(error)}.${help}` };
  }
  return { inOrder: true, says: `The file opens, at ${tilde(file)}.` };
}

/** A finished daily copy's name, with its day: tasks-2026-11-12.db. */
const COPY = /^tasks-(\d{4}-\d{2}-\d{2})\.db$/;

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Whether the tasks file is there at the current layout. Only reads, as
 * sealedFile does: a file that is missing or can't be read is not.
 */
function upToDate(file: string): boolean {
  if (!existsSync(file)) return false;
  try {
    const db = new DatabaseSync(file, { timeout: DEFAULT_BUSY_TIMEOUT_MS });
    try {
      return fileVersion(db) === CURRENT_VERSION;
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

function canWrite(path: string): boolean {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * When the last daily copy was made. Not in order only when the copies
 * can't be written, or none is there though the app has tried to make one
 * (it makes their folder first). A last copy days old is in order: the app
 * makes one each day it is open, and it may have been closed. The last copy
 * is the newest named today or earlier, as pruning ranks them: one named for
 * a later day (a clock that was wrong) is read as not there (B23-6). A folder
 * with only the copy before an update in it, beside a file at the current
 * layout, is an update's doing, not a failed copy (R-3). An empty folder is
 * not: a daily copy that fails makes the folder and leaves it empty, so it
 * keeps the "tried" words (R-1). The copy before an update, when there, is
 * named on the lines in order.
 */
export function checkCopies(_: unknown, env: NodeJS.ProcessEnv): Omit<Part, "part"> {
  const folder = dataFolder(env);
  const copies = copiesFolder(folder);
  const where = tilde(copies);
  if (!existsSync(copies)) {
    if (existsSync(folder) && !canWrite(folder)) {
      return { inOrder: false, says: `None, and ${APP_NAME} can't write in ${tilde(folder)} to make them. Give your user permission to write there.` };
    }
    return { inOrder: true, says: `None yet. ${APP_NAME} makes one each day it is open, in ${where}, and keeps the last ${DEFAULT_KEEP}.` };
  }
  if (!statSync(copies).isDirectory()) return { inOrder: false, says: `${where} is a file, so ${APP_NAME} can't put copies there. Move it away.` };
  if (!canWrite(copies)) return { inOrder: false, says: `${APP_NAME} can't write in ${where}, so it can't make new ones. Give your user permission to write there.` };
  const now = today(new Date());
  const lastName = `tasks-${now}.db`;
  const names = readdirSync(copies);
  const days = rankedCopies(names, lastName).map((name) => COPY.exec(name)![1]!);
  const before = isFile(join(copies, BEFORE_UPDATE_COPY));
  const also = before ? ` Your tasks as they were before the last update that changed their file are there too, in ${BEFORE_UPDATE_COPY}.` : "";
  const last = days.at(-1);
  if (last === undefined) {
    const others = names.filter((name) => !(COPY.test(name) && name > lastName) && name !== BEFORE_UPDATE_COPY);
    if (before && others.length === 0 && upToDate(databaseFile(folder))) {
      return { inOrder: true, says: `None yet. ${APP_NAME} makes one each day it is open, in ${where}, and keeps the last ${DEFAULT_KEEP}.${also}` };
    }
    return { inOrder: false, says: `None in ${where}, though ${APP_NAME} has tried to make one. Open ${APP_NAME}, then check again: if there is still none, the disk may be full.` };
  }
  const kept = days.length === 1 ? "1 is kept" : `${days.length} are kept`;
  return { inOrder: true, says: `The last one is from ${shortDay(last, now)}. ${kept} in ${where}.${also}` };
}

/** Start the installed connector on the app's own program and shake hands with it. The number of tools, or why not. */
function handshake(app: AppParts, env: NodeJS.ProcessEnv): number | string {
  const messages = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: `${COMMAND} doctor`, version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
  ];
  const ran = spawnSync(app.binary, [app.connector], {
    input: messages.map((m) => JSON.stringify(m)).join("\n") + "\n",
    env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
    encoding: "utf8",
    timeout: WAIT_MS,
  });
  if (ran.error) return reason(ran.error);
  type Answer = { id?: unknown; result?: { serverInfo?: unknown; tools?: unknown[] } };
  const answers = new Map<unknown, Answer>();
  for (const line of ran.stdout.split("\n")) {
    try {
      const message = JSON.parse(line) as Answer;
      answers.set(message.id, message);
    } catch {
      // Not an answer.
    }
  }
  const tools = answers.get(2)?.result?.tools;
  if (!answers.get(1)?.result?.serverInfo || !Array.isArray(tools)) return firstLine(ran) || `it exited ${ran.status}`;
  return tools.length;
}

/**
 * Nothing when Start and the hand-offs look where `claude` is (one of claudePlaces,
 * with the home they use); else one sentence saying they won't find it, and
 * where they look. Setup and doctor also search the PATH, which they don't.
 */
export function startLooksElsewhere(claude: string, env: NodeJS.ProcessEnv): string {
  const home = env.HOME || homedir();
  const places = claudePlaces(home);
  // Compared as files, not as written: a test's setting may name the file a link
  // in one of the places points to (Batch 21's review, R-1).
  if (places.some((place) => place === claude || sameFile(place, claude))) return "";
  const named = places.map((place) => tilde(place, home));
  return `Start and hand-offs won't find Claude Code at ${tilde(claude, home)}: they look only in ${named.slice(0, -1).join(", ")} and ${named.at(-1)}.`;
}

function checkConnector({ app, claude }: Places, env: NodeJS.ProcessEnv): Omit<Part, "part"> {
  if (!claude) {
    return { inOrder: false, says: `Claude Code isn't installed (no claude command found), so agents can't reach your tasks. Install it, then run setup: ${tilde(app.setup)}` };
  }
  const got = spawnSync(claude, ["mcp", "get", CONNECTOR], { env: plainEnv(env), encoding: "utf8", timeout: WAIT_MS });
  if (got.error) return { inOrder: false, says: `Couldn't ask Claude Code about it: ${reason(got.error)}.` };
  if (got.status !== 0) return { inOrder: false, says: `Claude Code doesn't have it, so agents can't reach your tasks. ${fixWith(app)}` };
  const found = connectorOwner(`${got.stdout}\n${got.stderr}`, app);
  if (found.owner === "brega") {
    return { inOrder: false, says: `Claude Code has a connector called "${CONNECTOR}", but it doesn't run ${APP_NAME}'s. ${fixWith(app)}` };
  }
  if (found.owner === "other") {
    // Setup leaves someone else's connector as it is (B39-7), so running it alone isn't the way out.
    return { inOrder: false, says: `Claude Code has a connector called "${CONNECTOR}" ${whoseWords(found.runs)}, so agents can't reach your tasks. ${REMOVE_IT}: ${tilde(app.setup)}` };
  }
  if (!existsSync(app.binary) || !existsSync(app.connector)) {
    return { inOrder: false, says: `Claude Code has it, but its files aren't in ${APP_NAME}. Install ${APP_NAME} again.` };
  }
  const tools = handshake(app, env);
  if (typeof tools === "string") return { inOrder: false, says: `Claude Code has it, but it doesn't answer (${tools}). Install ${APP_NAME} again.` };
  // In order either way: the connector works. Start and hand-offs are told apart in the same line.
  const elsewhere = startLooksElsewhere(claude, env);
  return { inOrder: true, says: `Claude Code runs it from ${APP_NAME} in every new session, with ${tools} tools.${elsewhere && ` ${elsewhere}`}` };
}

function checkCommand({ app, link }: Places, env: NodeJS.ProcessEnv): Omit<Part, "part"> {
  const folder = dirname(link);
  let isLink = false;
  try {
    isLink = lstatSync(link).isSymbolicLink();
  } catch {
    return { inOrder: false, says: `${COMMAND} isn't linked into ${tilde(folder)}. ${fixWith(app)}` };
  }
  if (!isLink) return { inOrder: false, says: `${tilde(link)} is a file of its own, not ${APP_NAME}'s command. Move it away, then run setup: ${tilde(app.setup)}` };
  const target = readlinkSync(link);
  if (target !== app.command) return { inOrder: false, says: `${tilde(link)} points at ${tilde(target)}, not at ${APP_NAME}'s own. ${fixWith(app)}` };
  const ran = spawnSync(link, ["help"], { env: plainEnv(env), encoding: "utf8", timeout: WAIT_MS });
  if (ran.status !== 0) return { inOrder: false, says: `${tilde(link)} doesn't run (${firstLine(ran)}). Install ${APP_NAME} again.` };
  if (!(env.PATH ?? "").split(":").includes(folder)) {
    return { inOrder: false, says: `It is linked into ${tilde(folder)}, but that folder isn't on your PATH, so typing ${COMMAND} won't find it.` };
  }
  return { inOrder: true, says: `${COMMAND} runs ${APP_NAME}'s own copy, linked from ${tilde(folder)}.` };
}

const NO_ACCESS: Record<Exclude<Access, "allowed">, string> = {
  denied: `Set up, but ${APP_NAME} has no access to Reminders. Turn it on in System Settings > Privacy & Security > Reminders.`,
  restricted: `Set up, but this Mac doesn't let ${APP_NAME} use Reminders: its access is managed, not yours to give.`,
  not_determined: `Set up, but ${ACCESS_AGAIN}`,
};

/**
 * Whether Brega can reach Reminders. With no list set in Settings it asks
 * nothing at all; else it reads Brega's access, which never asks macOS.
 * Never names a list: agents run doctor too, and your lists' names are yours.
 */
export async function checkReminders(env: NodeJS.ProcessEnv, bridge?: RemindersBridge): Promise<Omit<Part, "part">> {
  const folder = dataFolder(env);
  const chosen = readChosenLists(folder);
  const set = [chosen.personal && "a personal list", chosen.shared && "a shared list"].filter(Boolean);
  if (set.length === 0) return { inOrder: true, says: `Not set up: no list is picked in ${APP_NAME}'s Settings, so nothing goes to Reminders.` };
  let access: Access;
  try {
    access = await (bridge ?? openBridge(folder, env)).access();
  } catch (error) {
    const why = error instanceof RemindersError ? error.message.replace(/\.$/, "") : reason(error);
    return { inOrder: false, says: `Set up, but ${APP_NAME} couldn't read its access to Reminders: ${why}.` };
  }
  if (access === "allowed") return { inOrder: true, says: `Set up, with ${set.join(" and ")}, and ${APP_NAME} has access.` };
  return { inOrder: false, says: NO_ACCESS[access] };
}

/**
 * Who starts hand-offs on this Mac. Not in order when Brega's own launch
 * agent is there but isn't as the switch writes it: one that runs a `tasks`
 * that is gone (the app moved or removed) removes itself at its next run;
 * one that runs another `tasks` than the installed app's, or isn't one
 * Brega wrote, stays until Off in Settings removes it. Nor when the last
 * check couldn't do its work: Claude Code's usage couldn't be read, or it
 * failed (B39-3).
 */
export function checkScheduler(_: unknown, env: NodeJS.ProcessEnv): Omit<Part, "part"> {
  const found = whoStarts(env);
  // What the last check couldn't do (a fixed code from its note, B39-3): Brega's own scheduler's output goes nowhere else.
  let held = null;
  try {
    held = handoffsHeld(dataFolder(env));
  } catch {
    // No data folder named under the test runner.
  }
  if (held === null || handoffsStarter(env) === false) return found;
  return { inOrder: false, says: `${found.says} ${SCHEDULER_WORDS.held[held]}` };
}

/** Who starts hand-offs on this Mac, as checkScheduler says it before what the last check couldn't do. */
function whoStarts(env: NodeJS.ProcessEnv): Omit<Part, "part"> {
  const file = ownFile(env);
  if (file !== null && existsSync(file)) {
    const command = ownCommand(file);
    const off = `turn off "${SCHEDULER_WORDS.label}" in ${APP_NAME}'s Settings`;
    if (command === null) {
      return { inOrder: false, says: `${APP_NAME}'s own launch agent (${tilde(file)}) isn't one ${APP_NAME} wrote: it doesn't run ${APP_NAME}'s ${COMMAND} start-handoffs. To remove it, ${off}.` };
    }
    if (!existsSync(command)) {
      return { inOrder: false, says: `${APP_NAME}'s own launch agent (${tilde(file)}) runs ${tilde(command)}, which isn't there any more. It removes itself at its next run; to remove it now, ${off}.` };
    }
    if (command !== ownAppCommand(env)) {
      return { inOrder: false, says: `${APP_NAME}'s own launch agent (${tilde(file)}) runs ${tilde(command)}, not the ${COMMAND} in the installed app. To remove it, ${off}.` };
    }
    if (heartbeatRunsHandoffs(env)) return { inOrder: true, says: `The heartbeat's job starts them, so ${APP_NAME}'s own steps aside: turn it off in ${APP_NAME}'s Settings.` };
    return { inOrder: true, says: `${APP_NAME}'s own scheduler starts them: ${tilde(file)}, every 30 minutes.` };
  }
  if (heartbeatRunsHandoffs(env)) return { inOrder: true, says: "The heartbeat's job starts them." };
  if (otherRanLately(dataFolder(env))) return { inOrder: true, says: `Something on this Mac ran ${COMMAND} start-handoffs in the last 2 hours.` };
  return { inOrder: true, says: `Nothing starts them, so handed-off tasks won't start on their own. To have ${APP_NAME} start them, turn on "${SCHEDULER_WORDS.label}" in its Settings.` };
}

/**
 * Each part, checked. A place a test forgot to set stops it before any check
 * runs (PlaceError); anything else that goes wrong is that part not in order.
 */
export function checkUp(env: NodeJS.ProcessEnv): Part[] {
  const places: Places = { app: installedApp(env), link: commandLink(env), claude: claudeCommand(env) };
  const checks: [Part["part"], (places: Places, env: NodeJS.ProcessEnv) => Omit<Part, "part">][] = [
    ["app", checkApp],
    ["tasks", checkTasks],
    ["copies", checkCopies],
    ["connector", checkConnector],
    ["command", checkCommand],
    ["scheduler", checkScheduler],
  ];
  return checks.map(([part, check]) => {
    try {
      return { part, ...check(places, env) };
    } catch (error) {
      if (error instanceof PlaceError) throw error;
      return { part, inOrder: false, says: `Couldn't check it: ${reason(error)}.` };
    }
  });
}

/** Run the checks and say how they went. 0 if all is in order, 2 if not. */
export async function doctor(env: NodeJS.ProcessEnv, io: { out(text: string): void; err(text: string): void }, json: boolean): Promise<number> {
  let parts: Part[];
  try {
    parts = checkUp(env);
    let reminders: Omit<Part, "part">;
    try {
      reminders = await checkReminders(env);
    } catch (error) {
      if (error instanceof PlaceError) throw error;
      reminders = { inOrder: false, says: `Couldn't check it: ${reason(error)}.` };
    }
    parts.push({ part: "reminders", ...reminders });
  } catch (error) {
    io.err(error instanceof PlaceError ? error.message : `Something went wrong: ${reason(error)}.`);
    return 2;
  }
  const wrong = parts.filter((p) => !p.inOrder).length;
  if (json) {
    io.out(JSON.stringify({ inOrder: wrong === 0, parts }, null, 2));
  } else {
    io.out(parts.map((p) => `${LABELS[p.part]}: ${p.inOrder ? "in order" : "not in order"}. ${p.says}`).join("\n"));
    io.out("");
    io.out(wrong === 0 ? "All in order." : wrong === 1 ? "1 part isn't in order." : `${wrong} parts aren't in order.`);
  }
  return wrong === 0 ? 0 : 2;
}

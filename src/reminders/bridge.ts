// The bridge to Reminders (src/reminders/types.ts has the contract and why).
// Everything Brega does with Reminders goes through openBridge: the window's
// Settings, the connector and `tasks doctor`.
//
// How it reaches the helper:
// - In Brega as installed, the helper is its own small app inside Brega.app
//   (src/reminders/place.ts). The bridge starts it through `open`, never as
//   its own child, so macOS sees the helper asking for access, not the
//   session's terminal or Rex. The request and the answer go through two
//   files in a private folder of their own, removed on every path.
// - With a test's stand-in set (test-settings.ts), it runs that program
//   directly (tests/helpers/reminders-standin.ts).
// - Under the test runner without it, it refuses, so no test can reach the
//   real Reminders by forgetting the stand-in.
//
// The fence: a caller names a list's role (personal or shared), never its ID.
// The bridge looks the ID up in the lists file itself, and the helper checks
// it again against the lists file in Brega's fixed data folder, which no
// request names. What goes in is checked here first (plain
// text, a title on one line, a real day and time), so a request the helper
// would refuse never starts it.

import { execFile } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APP_ID, APP_NAME } from "../name.ts";
import { mustSet, testSetting } from "../test-settings.ts";
import { underTest } from "../under-test.ts";
import { ownHelper } from "./place.ts";
import {
  LIST_ROLES,
  READ_LIMIT,
  RemindersError,
  readChosenLists,
  type Access,
  type HelperAnswer,
  type HelperRequest,
  type ListRole,
  type NewReminder,
  type Reminder,
  type ReminderChange,
  type ReminderList,
  type RemindersBridge,
  type RemindersErrorCode,
} from "./types.ts";

/** The program that starts the helper as an app of its own. Only ever this one, and never under the test runner. */
export const OPEN = "/usr/bin/open";

/**
 * How long the bridge waits for an answer: a little past the helper's own
 * limit (20 seconds, or 150 for macOS's question, which waits on you), so the
 * helper normally says why first.
 */
export const WAIT_MS = 30_000;
export const ASK_WAIT_MS = 160_000;

/** The most of an answer the bridge reads: 200 reminders with long notes fit well inside. */
const ANSWER_CAP = 16 * 1024 * 1024;

/** The private folders that hold a request and its answer, while one is asked. */
export const REQUEST_FOLDER_PREFIX = `${APP_ID}.reminders-`;

/** Only for tests: a shorter wait. */
export interface BridgeOptions {
  waitMs?: number;
}

type Answered = Extract<HelperAnswer, { ok: true }>;

const fail = (code: RemindersErrorCode, message: string) => new RemindersError(code, message);
const NO_ANSWER = `${APP_NAME}'s Reminders helper didn't answer.`;
const UNREADABLE = `${APP_NAME}'s Reminders helper gave an answer ${APP_NAME} couldn't read.`;
const TOO_LONG = `${APP_NAME}'s Reminders helper didn't answer in time.`;
/** Said in the bridge's own words, whatever the helper said, so it always says where to turn it on. */
export const NO_ACCESS = `${APP_NAME} has no access to Reminders. Turn it on in System Settings > Privacy & Security > Reminders.`;

/** How the bridge reaches the helper. */
export type HelperRoute = { kind: "stand-in"; program: string } | { kind: "app"; open: string; app: string };

/**
 * A test's stand-in when one is set; else, outside tests, the
 * helper inside this Brega.app, through `open`. Under the test runner with
 * no stand-in, it refuses: no test reaches the real helper.
 */
export function helperRoute(env: NodeJS.ProcessEnv): HelperRoute {
  const program = testSetting(env, "remindersHelper");
  if (program) return { kind: "stand-in", program };
  if (underTest(env)) throw fail("failed", mustSet("remindersHelper", `a stand-in for ${APP_NAME}'s Reminders helper`));
  const app = ownHelper();
  if (app === null || !existsSync(app)) {
    throw fail("failed", `Reminders can be reached only from ${APP_NAME} as installed, with its helper inside. Install ${APP_NAME} again.`);
  }
  return { kind: "app", open: OPEN, app };
}

interface Ran {
  stdout: string;
  failed: boolean;
  timedOut: boolean;
}

/** Run a program with a clean environment and a time limit; it is stopped when the time is up. */
function runFor(program: string, args: string[], input: string | null, waitMs: number, started?: (child: ChildProcess) => void): Promise<Ran> {
  return new Promise((resolve) => {
    const child = execFile(
      program,
      args,
      { timeout: waitMs, killSignal: "SIGKILL", env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" }, maxBuffer: ANSWER_CAP, encoding: "utf8" },
      (error, stdout) => {
        const e = error as (Error & { killed?: boolean; signal?: string | null }) | null;
        resolve({ stdout: String(stdout ?? ""), failed: e !== null, timedOut: Boolean(e?.killed && e.signal === "SIGKILL") });
      },
    );
    child.stdin?.on("error", () => {
      // A program that ends without reading its request: its answer (or none) says so.
    });
    child.stdin?.end(input ?? "");
    started?.(child);
  });
}

/** The stand-in, run directly: the request on its input, the answer from its output. */
async function direct(program: string, request: HelperRequest, waitMs: number): Promise<string> {
  const ran = await runFor(program, [], JSON.stringify(request) + "\n", waitMs);
  if (ran.timedOut) throw fail("failed", TOO_LONG);
  return ran.stdout;
}

/** Request folders not yet removed: removed when the program ends, if a call never got to. */
const live = new Set<string>();
let sweepOnExit = false;

/** The stops a caller may be given while it waits (as in src/launch/usage.ts). */
const STOPS = ["SIGTERM", "SIGINT", "SIGHUP"] as const;
const SIGNAL_NUMBER: Record<(typeof STOPS)[number], number> = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 };

/**
 * Ask the helper app through `open`: as an app of its own (-n a new one, -g
 * behind everything, -j hidden), waited for (-W), with the request file as
 * its input and the answer file as its output. `open -W` doesn't pass on the
 * helper's exit code, so the answer file is the result. The folder is
 * private (only this user can read it) and removed on every path: when the
 * call ends, when the program ends, and when the caller is stopped (SIGTERM,
 * SIGINT, SIGHUP) mid-call, since a request can hold a reminder's words.
 */
export async function throughOpen(open: string, app: string, request: HelperRequest, waitMs: number): Promise<string> {
  if (!sweepOnExit) {
    sweepOnExit = true;
    process.once("exit", () => {
      for (const folder of live) rmSync(folder, { recursive: true, force: true });
    });
  }
  const folder = mkdtempSync(join(tmpdir(), REQUEST_FOLDER_PREFIX));
  live.add(folder);
  let child: ChildProcess | null = null;
  // Stopped mid-call: `open` is stopped and the folder removed. A program with
  // its own way to stop (the connector's) is left to it, and its exit removes
  // the folder too; with none, the stop ends it, as it would have anyway.
  const onStop = (signal: (typeof STOPS)[number]) => {
    child?.kill("SIGKILL");
    rmSync(folder, { recursive: true, force: true });
    live.delete(folder);
    if (process.listenerCount(signal) === 1) process.exit(128 + SIGNAL_NUMBER[signal]);
  };
  for (const signal of STOPS) process.on(signal, onStop);
  try {
    const requestFile = join(folder, "request.json");
    const answerFile = join(folder, "answer.json");
    writeFileSync(requestFile, JSON.stringify(request) + "\n", { mode: 0o600 });
    writeFileSync(answerFile, "", { mode: 0o600 });
    const args = ["-n", "-g", "-j", "-W", "--stdin", requestFile, "--stdout", answerFile, "--stderr", "/dev/null", app];
    const ran = await runFor(open, args, null, waitMs, (c) => (child = c));
    if (ran.timedOut) throw fail("failed", TOO_LONG);
    if (ran.failed) throw fail("failed", `${APP_NAME}'s Reminders helper couldn't be started. Install ${APP_NAME} again.`);
    if (statSync(answerFile).size > ANSWER_CAP) throw fail("failed", UNREADABLE);
    return readFileSync(answerFile, "utf8");
  } finally {
    for (const signal of STOPS) process.off(signal, onStop);
    rmSync(folder, { recursive: true, force: true });
    live.delete(folder);
  }
}

const CODES: readonly RemindersErrorCode[] = ["no_list", "no_access", "list_gone", "not_allowed", "not_found", "bad_input", "failed"];
const ACCESS: readonly Access[] = ["not_determined", "allowed", "denied", "restricted"];

/** The helper's answer, read strictly: a refusal becomes a RemindersError with a clean line. */
export function readAnswer(text: string): Answered {
  const line = text.split("\n")[0] ?? "";
  if (line.trim() === "") throw fail("failed", NO_ANSWER);
  let answer: unknown;
  try {
    answer = JSON.parse(line);
  } catch {
    throw fail("failed", UNREADABLE);
  }
  if (!answer || typeof answer !== "object") throw fail("failed", UNREADABLE);
  const a = answer as Record<string, unknown>;
  if (a.ok === true) return a as Answered;
  if (a.ok !== false) throw fail("failed", UNREADABLE);
  const code = CODES.includes(a.code as RemindersErrorCode) ? (a.code as RemindersErrorCode) : "failed";
  if (code === "no_access") throw fail(code, NO_ACCESS);
  const said = typeof a.message === "string" ? a.message.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim() : "";
  throw fail(code, said === "" ? NO_ANSWER : said.length > 300 ? `${said.slice(0, 299)}…` : said);
}

// What comes back, checked: only the fields the contract names.

const isText = (v: unknown): v is string => typeof v === "string";
const textOrNull = (v: unknown): v is string | null => v === null || typeof v === "string";

function aList(v: unknown): ReminderList {
  const l = (v ?? {}) as Record<string, unknown>;
  if (!isText(l.id) || l.id === "" || !isText(l.name)) throw fail("failed", UNREADABLE);
  return { id: l.id, name: l.name };
}

function aReminder(v: unknown): Reminder {
  const r = (v ?? {}) as Record<string, unknown>;
  if (!isText(r.id) || r.id === "" || !isText(r.title) || !textOrNull(r.note) || !textOrNull(r.day) || !textOrNull(r.time)) throw fail("failed", UNREADABLE);
  return { id: r.id, title: r.title, note: r.note, day: r.day, time: r.time };
}

function anAccess(v: unknown): Access {
  if (!ACCESS.includes(v as Access)) throw fail("failed", UNREADABLE);
  return v as Access;
}

function many<T>(v: unknown, one: (v: unknown) => T): T[] {
  if (!Array.isArray(v)) throw fail("failed", UNREADABLE);
  return v.map(one);
}

// What goes in, checked before the helper is started.

/** Characters that aren't plain text on one line: control characters and line breaks of any kind. */
const NOT_ONE_LINE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
/** In a note, lines and tabs are fine; other control characters aren't. */
const NOT_PLAIN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/;

const bad = (message: string) => fail("bad_input", message);

function oneLine(v: unknown, message: string): string {
  if (typeof v !== "string" || v.trim() === "" || NOT_ONE_LINE.test(v)) throw bad(message);
  return v;
}

function noteText(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string" || NOT_PLAIN.test(v)) throw bad("A note is plain text.");
  return v;
}

function dayText(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const date = new Date(Date.UTC(y, mo - 1, d));
    if (date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d) return v as string;
  }
  throw bad("A day is written YYYY-MM-DD, and is a real day.");
}

function timeText(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return v;
  throw bad("A time is written HH:MM, 24-hour.");
}

const TITLE = "A reminder needs a title, on one line.";
const TIME_NEEDS_DAY = "A time needs a day.";

function newReminder(r: NewReminder): NewReminder {
  if (!r || typeof r !== "object") throw bad(TITLE);
  const day = dayText(r.day);
  const time = timeText(r.time);
  if (time !== null && day === null) throw bad(TIME_NEEDS_DAY);
  return { title: oneLine(r.title, TITLE), note: noteText(r.note), day, time };
}

/** Only the fields given go to the helper; a field left out stays as it is. */
function reminderChange(c: ReminderChange): ReminderChange {
  if (!c || typeof c !== "object") throw bad("Nothing to change.");
  const out: ReminderChange = {};
  if (c.title !== undefined) out.title = oneLine(c.title, TITLE);
  if (c.note !== undefined) out.note = noteText(c.note);
  if (c.day !== undefined) out.day = dayText(c.day);
  if (c.time !== undefined) out.time = timeText(c.time);
  if (Object.keys(out).length === 0) throw bad("Nothing to change.");
  if (typeof out.time === "string" && out.day === null) throw bad(TIME_NEEDS_DAY);
  return out;
}

const reminderId = (id: unknown) => oneLine(id, "Which reminder? Its ID is missing.");

/**
 * The bridge for a data folder: its lists file names the two lists. The
 * helper checks them again against Brega's own fixed data folder, never this
 * one, so a trial run on another folder reaches no list.
 */
export function openBridge(dataFolder: string, env: NodeJS.ProcessEnv = process.env, options: BridgeOptions = {}): RemindersBridge {
  /** Ask the helper once: one request in, one answer out. */
  const ask = async (request: HelperRequest): Promise<Answered> => {
    const waitMs = options.waitMs ?? (request.op === "ask_for_access" ? ASK_WAIT_MS : WAIT_MS);
    const route = helperRoute(env);
    const text = route.kind === "stand-in" ? await direct(route.program, request, waitMs) : await throughOpen(route.open, route.app, request, waitMs);
    return readAnswer(text);
  };

  /** The ID of the role's list, from the lists file: never from the caller. */
  const listFor = (role: ListRole): string => {
    if (!LIST_ROLES.includes(role)) throw bad("A list is personal or shared.");
    const chosen = readChosenLists(dataFolder)[role];
    if (!chosen) throw fail("no_list", `No ${role} list is set in ${APP_NAME}'s Settings.`);
    return chosen.id;
  };

  return {
    access: async () => anAccess((await ask({ op: "access" })).access),
    askForAccess: async () => anAccess((await ask({ op: "ask_for_access" })).access),
    allLists: async () => many((await ask({ op: "all_lists" })).lists, aList),
    makeList: async (name) => aList((await ask({ op: "make_list", name: oneLine(name, "A list needs a name, on one line.") })).list),
    add: async (role, reminder) => {
      const list = listFor(role);
      return aReminder((await ask({ op: "add", list, reminder: newReminder(reminder) })).reminder);
    },
    read: async (role) => {
      const list = listFor(role);
      return many((await ask({ op: "read", list, limit: READ_LIMIT })).reminders, aReminder).slice(0, READ_LIMIT);
    },
    change: async (role, id, change) => {
      const list = listFor(role);
      return aReminder((await ask({ op: "change", list, id: reminderId(id), change: reminderChange(change) })).reminder);
    },
    remove: async (role, id) => {
      const list = listFor(role);
      await ask({ op: "remove", list, id: reminderId(id) });
    },
  };
}

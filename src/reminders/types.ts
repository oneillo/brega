// What Brega knows about Apple Reminders, and the one way it talks to them
// (Batch 33; the behaviour is spec.md, "Apple Reminders: a personal list and
// a shared one"). Written by the batch's lead so the bridge and Settings
// build against the same thing.
//
// How it reaches Reminders (the lead's choice, Batch 33): a small helper
// written in Swift, using EventKit, shipped inside Brega.app as an app of its
// own. It is always started through LaunchServices (`open`), never as a child
// of the caller, so macOS sees the helper asking for access, not the session's
// terminal or Rex. Access is then Brega's alone.
//
// The helper reads one request (a line of JSON) on its standard input and
// writes one answer (a line of JSON) on its standard output, then ends. The
// test stand-in (tests/helpers/reminders-standin.ts) keeps the same contract
// with reminders in a throwaway folder, so everything above the helper is
// tested without it.
//
// The fence is at the lowest level, twice: the bridge takes a list's role
// (personal or shared), never its ID, and looks the ID up in the lists file
// itself; and the helper refuses any list the lists file doesn't name,
// whoever asks. The helper reads that file only in Brega's own fixed data
// folder (~/Library/Application Support/<APP_ID>), worked out from its own
// app ID: no request names a file, so a program that starts the helper
// itself can't hand it a lists file of its own. A trial run on another data
// folder reaches no list (it fails closed). The one other thing either
// touches is the names and IDs of all his lists, for Settings to show him.
// No agent sees them.

import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The file in the data folder that names the two lists, by ID. Written only by Settings. */
export const REMINDER_LISTS_FILE = "reminder-lists.json";

/**
 * A stand-in for the helper: a program that keeps the helper's contract.
 * Under the test runner the bridge reaches nothing else: without this set,
 * it refuses (as `rex`, `claude` and `open` are refused).
 */
export const REMINDERS_HELPER_ENV = "TASKS_REMINDERS_HELPER";

/** The two lists an agent may use, by role. An agent names the role, never the list. */
export const LIST_ROLES = ["personal", "shared"] as const;
export type ListRole = (typeof LIST_ROLES)[number];

/**
 * Brega's access to Reminders, as macOS has it. Reading it never asks.
 * - not_determined: never asked (or asked again after a new build, if macOS forgets).
 * - allowed: full access.
 * - denied: refused, or turned off in System Settings.
 * - restricted: not his to give (a managed Mac).
 */
export type Access = "not_determined" | "allowed" | "denied" | "restricted";

/** One of his Reminders lists, as Reminders has it now. */
export interface ReminderList {
  id: string;
  name: string;
}

/**
 * The lists file's shape. Each role is null (None, the default) or a list
 * kept by its ID, with the name it had when last seen (shown while Reminders
 * can't be asked).
 */
export interface ChosenLists {
  personal: ReminderList | null;
  shared: ReminderList | null;
}

export const NO_LISTS: ChosenLists = { personal: null, shared: null };

/** Days are YYYY-MM-DD and times HH:MM (24-hour), in the Mac's own time zone. A time needs a day. */
export interface Reminder {
  id: string;
  title: string;
  note: string | null;
  day: string | null;
  time: string | null;
}

export interface NewReminder {
  title: string;
  note?: string | null;
  day?: string | null;
  time?: string | null;
}

/** What may change on a reminder: not its list. A field left out stays as it is; null clears it. */
export interface ReminderChange {
  title?: string;
  note?: string | null;
  day?: string | null;
  time?: string | null;
}

/** At most this many open reminders are read from a list. */
export const READ_LIMIT = 200;

/**
 * Why the bridge or the helper said no. Each comes with one plain line.
 * - no_list: that role is None in Settings.
 * - no_access: Brega has no access to Reminders (with where to turn it on).
 * - list_gone: the list is no longer in Reminders.
 * - not_allowed: a list the lists file doesn't name, or a reminder not in the role's list.
 * - not_found: no such reminder in that list.
 * - bad_input: a request the helper can't read (a time without a day, say).
 * - failed: anything else (the helper didn't answer in time, say).
 */
export type RemindersErrorCode = "no_list" | "no_access" | "list_gone" | "not_allowed" | "not_found" | "bad_input" | "failed";

export class RemindersError extends Error {
  readonly code: RemindersErrorCode;
  constructor(code: RemindersErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/**
 * The bridge: everything Brega does with Reminders goes through this.
 * Nothing here asks macOS for access but askForAccess, and that is called
 * only from his click in Settings.
 */
export interface RemindersBridge {
  /** Brega's access now. Never asks. */
  access(): Promise<Access>;
  /** Ask macOS for access (its own prompt, naming Brega). Only from his pick or new list in Settings. */
  askForAccess(): Promise<Access>;
  /** Every list's ID and name, for Settings only. Never asks: no_access unless allowed. */
  allLists(): Promise<ReminderList[]>;
  /** Make a plain list with this name, for Settings only. */
  makeList(name: string): Promise<ReminderList>;
  /** Add a reminder to the role's list. */
  add(role: ListRole, reminder: NewReminder): Promise<Reminder>;
  /** The open (not completed) reminders in the role's list, at most READ_LIMIT. */
  read(role: ListRole): Promise<Reminder[]>;
  /** Change a reminder in the role's list. */
  change(role: ListRole, id: string, change: ReminderChange): Promise<Reminder>;
  /** Delete a reminder in the role's list. */
  remove(role: ListRole, id: string): Promise<void>;
}

// The helper's contract: one request in, one answer out.

/**
 * What the helper is asked. No request names the lists file: the helper reads
 * the one in Brega's fixed data folder, and ignores any field not named here.
 */
export type HelperRequest =
  | { op: "access" }
  | { op: "ask_for_access" }
  | { op: "all_lists" }
  | { op: "make_list"; name: string }
  | { op: "add"; list: string; reminder: NewReminder }
  | { op: "read"; list: string; limit: number }
  | { op: "change"; list: string; id: string; change: ReminderChange }
  | { op: "remove"; list: string; id: string };

export type HelperAnswer =
  | { ok: true; access?: Access; lists?: ReminderList[]; list?: ReminderList; reminder?: Reminder; reminders?: Reminder[] }
  | { ok: false; code: RemindersErrorCode; message: string };

/**
 * Read the lists file in a data folder. Missing, unreadable or not in this
 * shape: both None, so a broken file reaches no list.
 */
export function readChosenLists(dataFolder: string): ChosenLists {
  try {
    return parseChosenLists(readFileSync(join(dataFolder, REMINDER_LISTS_FILE), "utf8"));
  } catch {
    return { ...NO_LISTS };
  }
}

/** The lists file's text, read strictly: anything off is None. */
export function parseChosenLists(text: string): ChosenLists {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ...NO_LISTS };
  }
  const one = (v: unknown): ReminderList | null => {
    if (!v || typeof v !== "object") return null;
    const { id, name } = v as Record<string, unknown>;
    return typeof id === "string" && id !== "" && typeof name === "string" ? { id, name } : null;
  };
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return { personal: one(r.personal), shared: one(r.shared) };
}

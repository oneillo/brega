// The two Reminders lists, picked or made in Settings (Batch 33, item 2; the
// window is src/main/settings.ts, the behaviour spec.md's "Apple Reminders").
// Nothing of Electron's here, so the tests can call it whole.
//
// The lists file in the data folder (REMINDER_LISTS_FILE) names each row's
// list by its ID in Reminders, with its name as last seen. Only Settings
// writes it: into a new private file, then renamed over the old one, so the
// bridge never reads half of it. A broken or missing file is both None
// (readChosenLists).
//
// Access to Reminders is asked for only here, and only on the person's pick:
// "Choose a list…", one of their lists, or a new list. Opening Settings reads
// access without asking, and the person's lists only once access is allowed;
// with both rows None it doesn't start the helper at all, so nothing of
// Reminders' runs before their first pick. A list's name changed in Reminders
// is followed, in the file and on screen; a list gone from Reminders stays
// picked, shown as gone, until the person picks another (the bridge refuses it
// to agents meanwhile).
//
// The page sends a row and a pick. Only those are read: the row must be one
// of the two, a list's ID one Reminders has just given, a new list's name
// plain text on one line, its unseen characters taken out, and capped. A call
// from any page but Settings is refused before anything is read.
import { randomBytes } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  LIST_ROLES,
  readChosenLists,
  REMINDER_LISTS_FILE,
  RemindersError,
  type Access,
  type ChosenLists,
  type ListRole,
  type ReminderList,
  type RemindersBridge,
} from "../reminders/types.ts";
import { ACCESS_AGAIN, LIST_NAME_CAP, LIST_MADE_NOT_SAVED, NAME_TOO_LONG, NO_ACCESS, NO_NAME, NOT_REACHED, NOT_SAVED, type ListChoice, type ListShown, type RemindersShown } from "../window/settings.ts";

/** What the main process's handlers get from Electron: only where the call came from is read (as for the folder's calls). */
export interface Caller {
  senderFrame?: { url?: string } | null;
}

/** Write the lists file: a new private file (0600), then renamed over the old one. Throws if it can't. */
export function writeChosenLists(data: string, chosen: ChosenLists): void {
  const temp = join(data, `.${REMINDER_LISTS_FILE}-${randomBytes(6).toString("hex")}`);
  const kept: ChosenLists = { personal: chosen.personal && { id: chosen.personal.id, name: chosen.personal.name }, shared: chosen.shared && { id: chosen.shared.id, name: chosen.shared.name } };
  try {
    writeFileSync(temp, `${JSON.stringify(kept, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    renameSync(temp, join(data, REMINDER_LISTS_FILE));
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

/** Line breaks of every kind, and control characters (C0, DEL, C1): each becomes a space. */
const BREAKS_AND_CONTROLS = /\r\n?|[\n\u{2028}\u{2029}\x00-\x1f\x7f-\x9f]/gu;

/**
 * Characters that draw nothing, taken out, as from a task's title
 * (src/store/inputs.ts, UNSEEN, which says why; the same four kept for emoji
 * and some languages).
 */
const UNSEEN = /(?![\u{200c}\u{200d}\u{fe0e}\u{fe0f}])[\p{Default_Ignorable_Code_Point}\u{fff9}-\u{fffb}]/gu;

/** A new list's name as typed: one line, unseen characters out, trimmed, capped. Or why it can't be used. */
export function cleanListName(value: unknown): { name: string } | { refused: string } {
  if (typeof value !== "string") return { refused: NO_NAME };
  const name = value.replace(BREAKS_AND_CONTROLS, " ").replace(UNSEEN, "").replace(/ {2,}/g, " ").trim();
  if (name === "") return { refused: NO_NAME };
  if ([...name].length > LIST_NAME_CAP) return { refused: NAME_TOO_LONG };
  return { name };
}

/** What Reminders said when asked, without asking for access. */
interface Seen {
  /** Null: Reminders couldn't be reached. */
  access: Access | null;
  /** Null unless access is allowed and the lists were read. */
  lists: ReminderList[] | null;
}

/** Read access, and the person's lists if it is allowed. Never asks. */
async function see(bridge: RemindersBridge): Promise<Seen> {
  let access: Access | null = null;
  try {
    access = await bridge.access();
    return { access, lists: access === "allowed" ? await bridge.allLists() : null };
  } catch {
    return { access, lists: null };
  }
}

/**
 * The Reminders part as the person sees it, from the file and what Reminders
 * said. Names changed in Reminders are followed in the file too. A line shows
 * only when it matters: `message` if given (the outcome of their pick);
 * otherwise, when a row has a list, that Brega has no access or couldn't reach
 * Reminders. With both rows None, opening Settings says nothing about
 * Reminders.
 */
function shown(data: string, seen: Seen, message: string | null = null): RemindersShown {
  let chosen = readChosenLists(data);
  const { lists } = seen;
  if (lists) {
    const now = (kept: ReminderList | null) => {
      const found = kept && lists.find((l) => l.id === kept.id);
      return found && found.name !== kept.name ? { id: kept.id, name: found.name } : kept;
    };
    const next: ChosenLists = { personal: now(chosen.personal), shared: now(chosen.shared) };
    if (next.personal !== chosen.personal || next.shared !== chosen.shared) {
      try {
        writeChosenLists(data, next);
      } catch {
        // Shown as Reminders has it all the same; written at the next look.
      }
      chosen = next;
    }
  }
  const row = (kept: ReminderList | null): ListShown | null => kept && { id: kept.id, name: kept.name, gone: lists !== null && !lists.some((l) => l.id === kept.id) };
  const set = chosen.personal !== null || chosen.shared !== null;
  const why =
    message ??
    (!set
      ? null
      : seen.access === null || (seen.access === "allowed" && lists === null)
        ? NOT_REACHED
        : seen.access === "allowed"
          ? null
          : seen.access === "not_determined"
            ? ACCESS_AGAIN
            : NO_ACCESS);
  return { personal: row(chosen.personal), shared: row(chosen.shared), lists, message: why };
}

/** The one line for a bridge that said no. */
const failure = (error: unknown) => (error instanceof RemindersError && error.code === "no_access" ? NO_ACCESS : NOT_REACHED);

/**
 * Settings' Reminders answers. `isOurs` says whether a call came from the
 * Settings page; `data` is the data folder and `bridge` the way to Reminders,
 * both read at each call. One answer at a time, in the order asked, so two
 * picks never write the file at once.
 */
export function reminderAnswers(isOurs: (caller: Caller) => boolean, data: () => string, bridge: () => RemindersBridge) {
  let line: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const done = line.then(work, work);
    line = done.catch(() => undefined);
    return done;
  };
  const ours = (caller: Caller) => {
    if (!isOurs(caller)) throw new Error("Not the app's own Settings window.");
  };

  /** The person's pick, kept or refused. Asks macOS for access only here, and only if it was never asked. */
  async function choose(role: ListRole, choice: ListChoice): Promise<RemindersShown> {
    const folder = data();
    const reminders = bridge();
    const keep = (list: ReminderList | null): string | null => {
      try {
        writeChosenLists(folder, { ...readChosenLists(folder), [role]: list });
        return null;
      } catch {
        return NOT_SAVED;
      }
    };
    const kind = choice.kind;
    if (kind === "none") {
      const saved = keep(null);
      return shown(folder, await see(reminders), saved);
    }
    // A new list's name is checked before anything is asked.
    let name = "";
    if (kind === "new") {
      const cleaned = cleanListName(choice.name);
      if ("refused" in cleaned) return shown(folder, await see(reminders), cleaned.refused);
      name = cleaned.name;
    }
    try {
      let access = await reminders.access();
      if (access === "not_determined") access = await reminders.askForAccess();
      if (access !== "allowed") return shown(folder, { access, lists: null }, NO_ACCESS);
      if (kind === "ask") return shown(folder, { access, lists: await reminders.allLists() });
      if (kind === "list") {
        const lists = await reminders.allLists();
        const picked = lists.find((l) => l.id === choice.id);
        // Not one Reminders has now: nothing is kept, and the menu shows what there is.
        return shown(folder, { access, lists }, picked ? keep({ id: picked.id, name: picked.name }) : null);
      }
      const made = await reminders.makeList(name);
      // The list is in Reminders now, kept or not: say so if it wasn't.
      const saved = keep({ id: made.id, name: made.name }) === null ? null : LIST_MADE_NOT_SAVED;
      return shown(folder, await see(reminders), saved);
    } catch (error) {
      return shown(folder, { access: null, lists: null }, failure(error));
    }
  }

  return {
    /** The Reminders part now. Never asks for access; with both rows None, never starts the helper. */
    async reminders(caller: Caller): Promise<RemindersShown> {
      ours(caller);
      return inTurn(async () => {
        const folder = data();
        const chosen = readChosenLists(folder);
        if (chosen.personal === null && chosen.shared === null) return shown(folder, { access: null, lists: null });
        return shown(folder, await see(bridge()));
      });
    },
    /** A row's pick. Only the row and the pick's own fields are read. */
    async chooseList(caller: Caller, role: unknown, choice: unknown): Promise<RemindersShown> {
      ours(caller);
      if (typeof role !== "string" || !(LIST_ROLES as readonly string[]).includes(role)) throw new Error("Not one of the two lists.");
      const picked = readChoice(choice);
      if (!picked) throw new Error("Not a pick Settings makes.");
      return inTurn(() => choose(role as ListRole, picked));
    },
  };
}

/** The pick, from only the fields it has. Anything else: null. */
function readChoice(value: unknown): ListChoice | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  switch (v.kind) {
    case "none":
    case "ask":
      return { kind: v.kind };
    case "list":
      return typeof v.id === "string" && v.id !== "" ? { kind: "list", id: v.id } : null;
    case "new":
      return { kind: "new", name: typeof v.name === "string" ? v.name : "" };
    default:
      return null;
  }
}

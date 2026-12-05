// Reading what was typed after the command's name. Nothing here touches the
// store: a bad command is refused before the database is opened.
//
// Who is calling is never read from here. No flag or argument names the
// caller (see actor.ts).

import { MAX_REPEAT_INTERVAL, WEEKDAYS, parseTaskRef, type Day, type RepeatEvery, type RepeatRule, type TaskId, type Weekday } from "../store/types.ts";
import { dayFromWords } from "../days.ts";
import { today as macDay } from "../store/groups.ts";
import { COMMAND } from "../name.ts";

/** A mistake in what was typed. Its message is one plain line. */
export class UsageError extends Error {}

type OptionKind = "flag" | "text";

interface CommandShape {
  options: Record<string, OptionKind>;
  /** What comes after the command: nothing, one task, or a title's words. */
  takes: "nothing" | "task" | "words";
}

const COMMANDS: Record<string, CommandShape> = {
  list: { options: { all: "flag", search: "text", deferred: "flag" }, takes: "nothing" },
  show: { options: {}, takes: "task" },
  add: { options: { notes: "text", defer: "text", due: "text", repeat: "text", suggest: "text" }, takes: "words" },
  done: { options: { note: "text" }, takes: "task" },
  drop: { options: { note: "text" }, takes: "task" },
  restore: { options: {}, takes: "task" },
  "handoffs-due": { options: {}, takes: "nothing" },
  "start-handoffs": { options: {}, takes: "nothing" },
  doctor: { options: {}, takes: "nothing" },
  help: { options: {}, takes: "nothing" },
};

/** Options every command takes. */
const SHARED: Record<string, OptionKind> = { json: "flag", help: "flag" };

export type Command =
  | { name: "help" }
  | { name: "list"; json: boolean; all: boolean; search: string | null; deferred: boolean }
  | { name: "show"; json: boolean; id: TaskId }
  | {
      name: "add";
      json: boolean;
      title: string;
      notes: string | null;
      deferUntil: Day | null;
      due: Day | null;
      repeat: RepeatRule | null;
      suggestedAgent: string | null;
    }
  | { name: "done" | "drop"; json: boolean; id: TaskId; note: string | null }
  | { name: "restore"; json: boolean; id: TaskId }
  | { name: "handoffs-due"; json: boolean }
  | { name: "start-handoffs"; json: boolean }
  | { name: "doctor"; json: boolean };

/** What was typed, as a command. Throws UsageError with a plain line if it can't be read. */
export function parseCommand(argv: string[], today: Date = new Date()): Command {
  const [name, ...rest] = argv;
  if (name === undefined || name === "help" || name === "--help" || name === "-h") return { name: "help" };
  const shape = own(COMMANDS, name);
  if (!shape) throw new UsageError(`"${name}" isn't a command. Run "${COMMAND} help" to see them.`);

  const words: string[] = [];
  const flags = new Set<string>();
  const texts = new Map<string, string>();
  let onlyWords = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (onlyWords || !arg.startsWith("-") || arg === "-") {
      words.push(arg);
      continue;
    }
    if (arg === "--") {
      onlyWords = true;
      continue;
    }
    if (arg === "-h") {
      flags.add("help");
      continue;
    }
    const eq = arg.indexOf("=");
    const option = arg.startsWith("--") ? arg.slice(2, eq > 0 ? eq : undefined) : "";
    const kind = own(SHARED, option) ?? own(shape.options, option);
    if (!kind) {
      const hint = arg.startsWith("--") ? "" : ` To use it as words, put -- before it.`;
      throw new UsageError(`"${name}" doesn't take ${arg.slice(0, eq > 0 ? eq : undefined)}.${hint} Run "${COMMAND} help" to see what it takes.`);
    }
    if (kind === "flag") {
      if (eq > 0) throw new UsageError(`--${option} doesn't take a value.`);
      flags.add(option);
      continue;
    }
    const value = eq > 0 ? arg.slice(eq + 1) : rest[++i];
    if (value === undefined) throw new UsageError(`--${option} needs a value.`);
    texts.set(option, value);
  }

  if (flags.has("help")) return { name: "help" };
  const json = flags.has("json");
  const text = (option: string) => texts.get(option) ?? null;
  /** A name or words to look for: blank means none. */
  const trimmed = (option: string) => text(option)?.trim() || null;

  if (shape.takes === "nothing" && words.length > 0) {
    throw new UsageError(`"${name}" doesn't take "${words[0]}". Run "${COMMAND} help" to see what it takes.`);
  }
  if (shape.takes === "task" && words.length !== 1) {
    throw new UsageError(words.length === 0 ? `Say which task: ${COMMAND} ${name} T-12` : `"${name}" takes one task at a time.`);
  }
  const id = shape.takes === "task" ? taskIdFrom(words[0]!) : 0;

  switch (name) {
    case "list":
      return { name, json, all: flags.has("all"), search: trimmed("search"), deferred: flags.has("deferred") };
    case "show":
    case "restore":
      return { name, json, id };
    case "done":
    case "drop":
      return { name, json, id, note: text("note") };
    case "handoffs-due":
    case "start-handoffs":
      return { name, json };
    case "doctor":
      return { name, json };
    case "add": {
      const title = words.join(" ").trim();
      if (!title) throw new UsageError(`Give the task a title: ${COMMAND} add Renew passports`);
      return {
        name,
        json,
        title,
        notes: text("notes"),
        deferUntil: dayFrom("defer", text("defer"), today),
        due: dayFrom("due", text("due"), today),
        repeat: repeatFrom(text("repeat")),
        suggestedAgent: trimmed("suggest"),
      };
    }
    default:
      return { name: "help" };
  }
}

/** A table's own entry, so words like "constructor" match nothing. */
function own<T>(table: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

function taskIdFrom(word: string): TaskId {
  const id = parseTaskRef(word);
  if (id === null) throw new UsageError(`"${word}" isn't a task ID. Use one like T-12.`);
  return id;
}

/** "YYYY-MM-DD" for a date, in the Mac's own time zone: the store's one way of saying it. */
export const localDay = (date: Date): Day => macDay(date);

/**
 * A day typed as the window reads one (src/days.ts, Batch 12): 2026-12-01,
 * today, tomorrow, fri, "next tue", "in 3 days", "nov 20" or 12/1, a short
 * date read in the order this process's language and region write it.
 */
function dayFrom(option: string, typed: string | null, today: Date): Day | null {
  if (typed === null) return null;
  const day = dayFromWords(typed, localDay(today));
  if (day !== null) return day;
  throw new UsageError(`--${option} takes a day like 2026-12-01, tomorrow, fri or "in 3 days", not "${typed}".`);
}

const SHORT_REPEATS: Record<string, RepeatEvery> = { daily: "day", weekly: "week", monthly: "month", yearly: "year" };
const DAY_NAMES: Record<Weekday, string> = {
  mon: "monday",
  tue: "tuesday",
  wed: "wednesday",
  thu: "thursday",
  fri: "friday",
  sat: "saturday",
  sun: "sunday",
};

/**
 * How often, in short words: "daily", "weekly", "monthly", "yearly",
 * "every 2 weeks", "every other month", and for weeks the days it comes
 * back on: "weekly on mon,thu", "every 2 weeks on tue and fri", or just
 * "every monday". Days can be written mon, monday or mondays.
 */
function repeatFrom(typed: string | null): RepeatRule | null {
  if (typed === null) return null;
  const text = typed.trim().toLowerCase().replace(/\s+/g, " ");
  const wrong = () =>
    new UsageError(`--repeat takes how often, like daily, weekly, "every 2 weeks" or "weekly on mon,thu", not "${typed}".`);

  const m = /^(?:(daily|weekly|monthly|yearly)|every(?: (\d+|other))? (day|week|month|year)s?)(?: on (.+))?$/.exec(text);
  if (m) {
    const every = m[1] ? SHORT_REPEATS[m[1]]! : (m[3] as RepeatEvery);
    const interval = m[2] === "other" ? 2 : m[2] ? Number(m[2]) : 1;
    if (interval < 1 || interval > MAX_REPEAT_INTERVAL) {
      throw new UsageError(`--repeat can be every 1 to ${MAX_REPEAT_INTERVAL} ${every}s, not "${typed}".`);
    }
    if (m[4] !== undefined && every !== "week") throw new UsageError(`Only a weekly repeat comes back on chosen days, not "${typed}".`);
    const weekdays = m[4] === undefined ? null : weekdaysFrom(m[4]);
    if (weekdays === null && m[4] !== undefined) throw wrong();
    return { every, interval, weekdays };
  }
  const days = /^every (.+)$/.exec(text);
  const weekdays = days ? weekdaysFrom(days[1]!) : null;
  if (weekdays === null) throw wrong();
  return { every: "week", interval: 1, weekdays };
}

/** "mon,thu", "tuesday and friday" or "mondays": the days, in week order. Null if a word isn't a day. */
function weekdaysFrom(text: string): Weekday[] | null {
  const words = text.split(/[\s,]+/).filter((w) => w !== "" && w !== "and");
  const found = new Set<Weekday>();
  for (const word of words) {
    const day = WEEKDAYS.find((d) => word.length >= 3 && (DAY_NAMES[d].startsWith(word) || word === `${DAY_NAMES[d]}s`));
    if (!day) return null;
    found.add(day);
  }
  return found.size === 0 ? null : WEEKDAYS.filter((d) => found.has(d));
}

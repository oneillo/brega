// Checking what callers send, before it reaches the file. Every refusal is a
// StoreError "invalid" with a message a person can act on. The command line
// and the connector pass on what they are given, so this is where a bad
// date, a long title or an unknown field is caught, whoever sent it.

import { APP_NAME } from "../name.ts";
import { today } from "./groups.ts";
import { MAX_REPEAT_INTERVAL, REPEAT_EVERY, StoreError, WEEKDAYS, type Day, type RepeatRule, type Weekday } from "./types.ts";

export const LIMITS = {
  title: 500,
  notes: 100_000,
  line: 10_000,
  listDefault: 200,
  listMax: 1000,
  /** The most tasks one session nobody is watching may add (security review W-4). */
  unwatchedTasks: 20,
  /**
   * The most lines one session nobody is watching may put on the trail:
   * trail lines, changes, starts, drops and tasks it made, together (security
   * retest R-6). A run adds a line for each step that matters, so a long one
   * writes a few dozen.
   */
  unwatchedLines: 100,
  /** Lines past that kept for finishing its task or handing it back, so a run at the limit can still end cleanly. */
  unwatchedEnding: 5,
  /** The longest notes a session nobody is watching may write: as long as a trail line (R-6). */
  unwatchedNotes: 10_000,
  /** A reminder's title: one line (spec, Apple Reminders). */
  reminderTitle: 200,
  /** A reminder's note. */
  reminderNote: 2000,
  /** The most reminders any one session adds, waiting ones included. */
  remindersPerSession: 20,
  /** Decisions (Batch 36; spec, "Decisions: the calls only he can make"): the lengths, so an item fits on one screen. */
  decisionName: 40,
  decisionQuestion: 120,
  decisionReasonWhy: 150,
  decisionWhatWaits: 250,
  decisionOptionName: 60,
  decisionOptionMeans: 200,
  decisionOptionChanges: 200,
  decisionPickWhy: 400,
  /** His words with an answer. */
  decisionWords: 2000,
  /** An agent's line when it confirms, withdraws or closes one. */
  decisionCloseWhy: 400,
  decisionFiles: 3,
  /** Open decisions (state "open": waiting for his answer) one asking session may have. */
  decisionsPerSession: 3,
  /** Open decisions one name may have. */
  decisionsPerName: 3,
  /** Open decisions in all. */
  decisionsInAll: 15,
  /** Decisions one hand-off may ask, counted in its unwatchedLines. */
  decisionsPerHandoff: 1,
  /**
   * Decisions any other session may ask in all, withdrawn and closed ones
   * included, so one in a loop can't ask and withdraw without end, each
   * staying under "Closed this week" (security review B36-S7).
   */
  decisionsAskedPerSession: 10,
  /** Days with no ask, replace or confirm before an open decision shows "Not confirmed". */
  decisionStaleDays: 7,
  /** Days a closed or answered decision stays under "Closed this week" and in list_decisions. */
  decisionClosedDays: 7,
  /**
   * How many times the session that asked may replace one decision's words.
   * The trail keeps the old words each time, so without a cap one session
   * could grow a decision's trail without end. A confirm writes at most one
   * line a day, for the same reason.
   */
  decisionReplaces: 5,
  /** The most names in use ask_decision gives back with a new name. */
  decisionNamesShown: 50,
} as const;

const invalid = (message: string) => new StoreError("invalid", message);

/** Characters as a person counts them (an emoji is one). */
const length = (text: string) => [...text].length;

const isText = (value: unknown): value is string => typeof value === "string";

/**
 * Control characters: C0 other than tab and line break, DEL, and C1. They are
 * invisible, and a terminal acts on some of them (Escape starts codes that
 * hide or rewrite text), so no text the store keeps may hold them.
 */
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;

/**
 * Characters that draw nothing, or that turn the text around them: every
 * character Unicode lists as drawing nothing (its Default_Ignorable_Code_Point
 * property), and the three interlinear annotation marks (U+FFF9 to U+FFFB),
 * which draw nothing too. That list holds the tag letters, the controls that
 * set which way text runs and the marks that nudge it, the zero-width space,
 * the word joiner, the byte order mark, the variation selectors, the soft
 * hyphen, the Hangul fillers, and the rest. With them a task could hold words
 * you can't see in the window, spelled out as bytes or read there in
 * another order than an agent reads it (security review W-3, retest R-5).
 * They are taken out rather than refused: text pasted from a web page often
 * carries a few, and a paste that fails is friction.
 *
 * Four stay, because emoji and some languages need them: the two joiners
 * (U+200C, U+200D) and the two selectors that say whether a sign is drawn as
 * an emoji or as text (U+FE0E, U+FE0F). A flag of England, Scotland or Wales
 * is made with tag letters, so it is left as a plain black flag. Written with
 * escapes, so this file holds no character that draws nothing itself.
 */
const UNSEEN = /(?![\u{200c}\u{200d}\u{fe0e}\u{fe0f}])[\p{Default_Ignorable_Code_Point}\u{fff9}-\u{fffb}]/gu;

/**
 * The text with the characters that draw nothing taken out, and nothing else
 * changed. For text Brega reads rather than takes in, such as what someone
 * wrote in a Reminders list (security review B34-S3).
 */
export const withoutUnseen = (text: string) => text.replace(UNSEEN, "");

/**
 * Every line break as a plain one: Windows and old Mac breaks, and Unicode's
 * line and paragraph separators (U+2028, U+2029), which a reader may take as
 * a break too. A title then makes them spaces; notes and trail lines keep
 * them as plain breaks, so what a run writes breaks only where the window
 * shows a break (security review P-2).
 */
const BREAKS = /\r\n?|[\u{2028}\u{2029}]/gu;

/**
 * The text with every line break made plain and the characters that draw
 * nothing taken out, or a refusal if it holds a control character.
 */
function plain(text: string, what: string): string {
  const out = text.replace(BREAKS, "\n");
  if (CONTROL.test(out)) throw invalid(`${what} can't contain control characters (invisible codes such as Escape).`);
  return out.replace(UNSEEN, "");
}

/** Refuses any field not in `allowed`, so a caller can't slip in a status or an origin. */
export function onlyFields(input: unknown, allowed: readonly string[], what: string): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw invalid(`${what} must be a set of fields.`);
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) throw invalid(`"${key}" can't be set here. ${what} can have: ${allowed.join(", ")}.`);
  }
  return input as Record<string, unknown>;
}

/** One line, trimmed, 1 to 500 characters. Line breaks become spaces. No control characters. */
export function title(value: unknown): string {
  if (value === undefined || value === null) throw invalid("A task needs a title.");
  if (!isText(value)) throw invalid("A title must be text.");
  const line = plain(value, "A title").replace(/\n/g, " ").trim();
  if (line === "") throw invalid("A task needs a title.");
  if (length(line) > LIMITS.title) throw invalid(`A title can be at most ${LIMITS.title} characters.`);
  return line;
}

/**
 * Free text up to 100,000 characters. Null or nothing means none. From a
 * session nobody is watching, up to 10,000, as long as a trail line: each
 * change of the notes puts the old ones on the trail for good, so 100 changes
 * of 100,000 could grow one task's trail by ten million characters (security
 * retest R-6).
 */
export function notes(value: unknown, unwatched = false): string {
  if (value === null || value === undefined) return "";
  if (!isText(value)) throw invalid("Notes must be text.");
  const text = plain(value, "Notes");
  const most = unwatched ? LIMITS.unwatchedNotes : LIMITS.notes;
  if (length(text) > most) {
    throw invalid(`Notes can be at most ${most.toLocaleString("en-US")} characters${unwatched ? " from a session nobody is watching" : ""}.`);
  }
  return text;
}

/** A trail line or a note on finishing: 1 to 10,000 characters after trimming. */
export function line(value: unknown, what: string): string {
  if (!isText(value)) throw invalid(`${what} must be text.`);
  const text = plain(value, what).trim();
  if (text === "") throw invalid(`${what} can't be empty.`);
  if (length(text) > LIMITS.line) throw invalid(`${what} can be at most ${LIMITS.line.toLocaleString("en-US")} characters.`);
  return text;
}

/** An optional note: null, nothing or blank (spaces, or characters that draw nothing) means none. */
export function optionalLine(value: unknown, what: string): string | null {
  if (value === null || value === undefined || (isText(value) && value.replace(UNSEEN, "").trim() === "")) return null;
  return line(value, what);
}

/** A real calendar day as YYYY-MM-DD. Blank or null means none. */
export function day(value: unknown, what: string): Day | null {
  if (value === null || value === undefined || value === "") return null;
  if (!isText(value)) throw invalid(`${what} must be a day written YYYY-MM-DD.`);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const date = new Date(Date.UTC(y, mo - 1, d));
    if (y >= 1 && date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d) return value.trim();
  }
  throw invalid(`${what} must be a real day written YYYY-MM-DD, like 2026-12-01. "${value}" isn't one.`);
}

const REPEAT_HELP = `A repeat is a rule like { "every": "week", "interval": 2, "weekdays": ["mon", "thu"] }.`;

/**
 * A repeat rule (types.ts, RepeatRule), checked and made plain: the interval
 * 1 if left out, the weekdays null if left out, and in week order with none
 * twice. Null means it doesn't repeat.
 */
export function repeat(value: unknown): RepeatRule | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw invalid(`${REPEAT_HELP} "${String(value)}" isn't one.`);
  const rule = onlyFields(value, ["every", "interval", "weekdays"], "A repeat");
  const every = rule.every;
  if (!isText(every) || !(REPEAT_EVERY as readonly string[]).includes(every)) {
    throw invalid(`A repeat's "every" must be one of: ${REPEAT_EVERY.join(", ")}.`);
  }
  const interval = rule.interval ?? 1;
  if (typeof interval !== "number" || !Number.isInteger(interval) || interval < 1 || interval > MAX_REPEAT_INTERVAL) {
    throw invalid(`A repeat's "interval" must be a whole number from 1 to ${MAX_REPEAT_INTERVAL}: 1 is every ${every}, 2 every second one.`);
  }
  let weekdays: Weekday[] | null = null;
  if (rule.weekdays !== undefined && rule.weekdays !== null) {
    if (every !== "week") throw invalid(`Only a weekly repeat can have weekdays. This one is every ${every}.`);
    const days = rule.weekdays;
    if (!Array.isArray(days) || days.some((d) => !isText(d) || !(WEEKDAYS as readonly string[]).includes(d))) {
      throw invalid(`A repeat's "weekdays" must be a list of: ${WEEKDAYS.join(", ")}.`);
    }
    if (days.length === 0) throw invalid(`A repeat's "weekdays" needs at least one day. Leave it out for once a week.`);
    weekdays = WEEKDAYS.filter((d) => days.includes(d));
  }
  return { every: every as RepeatRule["every"], interval, weekdays };
}

const AGENT = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

/**
 * Words that read as you or as no one. The window calls you "You", so an
 * agent named "you" would make its task read as yours (security review W-6).
 */
const NOT_AGENTS: readonly string[] = ["you", "me", "the person", "none", "null", "nobody"];

/**
 * A name as the window shows it, in small letters: dashes and underscores
 * become spaces and the ends are trimmed, as agentName does in
 * src/renderer/lists/words.ts. So "you_" and "You--" are checked as the
 * "You" they read as (security retest R-4).
 */
const asShown = (name: string) => name.replace(/[-_]+/g, " ").trim().toLowerCase();

const USE_INSTEAD = `Use a name like "writer" or "claude".`;

/**
 * An agent's name as the window shows it and the trail says it: "writer" is
 * "Writer", "financial-advisor" is "Financial advisor", "claude" is "Claude"
 * (Batch 7, R-2). The same words as agentName in src/renderer/lists/words.ts.
 */
export function agentLabel(name: string): string {
  const words = name.replace(/[-_]+/g, " ").trim();
  return words === "" ? "An agent" : words[0]!.toUpperCase() + words.slice(1);
}

/** Whether two agents' names (or nobody, null) are the same agent: names match whatever their capitals ("Writer" is writer). */
export const sameAgent = (a: string | null, b: string | null) => (a === null || b === null ? a === b : a.toLowerCase() === b.toLowerCase());

/** An agent's name, like "writer" or "claude". */
export function agent(value: unknown): string {
  if (isText(value) && AGENT.test(value)) {
    const shown = asShown(value);
    if (NOT_AGENTS.includes(shown)) throw invalid(`"${value}" can't be an agent's name: it would read as you, or as no one. ${USE_INSTEAD}`);
    // Nor the app's own name: a task an agent holds would read as the app's.
    if (shown === APP_NAME.toLowerCase()) throw invalid(`"${value}" can't be an agent's name: it would read as the app, ${APP_NAME}. ${USE_INSTEAD}`);
    return value;
  }
  throw invalid(`"${String(value)}" isn't an agent's name. Use letters, digits, - and _ (at most 64), like "writer" or "claude".`);
}

/** Who: an agent's name, or null (or blank) for you. */
export function who(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  return agent(value);
}

/** A suggested agent: an agent's name, or null (or blank) for none. */
export const suggestedAgent = who;

/**
 * A moment to hand off at. Years 1000 to 9999 only: outside them the stored
 * form changes shape and would no longer sort by time.
 */
export function moment(value: unknown): Date {
  if (value instanceof Date && !Number.isNaN(value.getTime()) && value.getUTCFullYear() >= 1000 && value.getUTCFullYear() <= 9999) return value;
  throw invalid("The start time must be a real date and time.");
}

/** How many tasks a list returns: 200 unless asked, never more than 1000. */
export function limit(value: unknown): number {
  if (value === undefined || value === null) return LIMITS.listDefault;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) throw invalid("A limit must be a whole number of 1 or more.");
  return Math.min(value, LIMITS.listMax);
}

/** How many a list found, in words: "202", or "1,000 or more" when it found as many as the store reads at once. */
export const howMany = (found: number) => (found >= LIMITS.listMax ? `${LIMITS.listMax.toLocaleString("en-US")} or more` : String(found));

// Dates and times in words, in the Mac's own time zone.

const two = (n: number) => String(n).padStart(2, "0");

/** "2026-11-12" for the local day of `date`. */
export const localDay = today;

/** "2026-11-12 09:00", local time. */
export const localTime = (date: Date) => `${localDay(date)} ${two(date.getHours())}:${two(date.getMinutes())}`;

// A reminder's words (spec, Apple Reminders): plain text, capped shorter
// than a task's, cleaned as a task's are (line breaks made plain, the
// characters that draw nothing taken out, control characters refused).

/** A reminder's title: one line (a line break becomes a space), 1 to LIMITS.reminderTitle characters. */
export function reminderTitle(value: unknown): string {
  if (value === undefined || value === null) throw invalid("A reminder needs a title.");
  if (!isText(value)) throw invalid("A reminder's title must be text.");
  const line = plain(value, "A reminder's title").replace(/\n/g, " ").replace(/\s+/g, " ").trim();
  if (line === "") throw invalid("A reminder needs a title.");
  if (length(line) > LIMITS.reminderTitle) throw invalid(`A reminder's title can be at most ${LIMITS.reminderTitle} characters.`);
  return line;
}

/** A reminder's note: up to LIMITS.reminderNote characters. Null, nothing or blank means none. */
export function reminderNote(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (!isText(value)) throw invalid("A reminder's note must be text.");
  const text = plain(value, "A reminder's note").trim();
  if (text === "") return null;
  if (length(text) > LIMITS.reminderNote) throw invalid(`A reminder's note can be at most ${LIMITS.reminderNote.toLocaleString("en-US")} characters.`);
  return text;
}

/** A reminder's day: a real day, YYYY-MM-DD, in the Mac's time zone. Null or blank means none. */
export const reminderDay = (value: unknown): Day | null => day(value, "A reminder's day");

/** A reminder's time of day: HH:MM, 24-hour, in the Mac's time zone. Null or blank means none. */
export function reminderTime(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (isText(value) && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim())) return value.trim();
  throw invalid(`A reminder's time must be written HH:MM, 24-hour, like 09:30 or 17:00. "${String(value)}" isn't one.`);
}

/** A time needs a day: with a time and no day, a refusal. */
export function timeNeedsDay(dayValue: Day | null, timeValue: string | null): void {
  if (timeValue !== null && dayValue === null) throw invalid("A reminder's time needs a day: give day too.");
}

// A decision's words (Batch 36; spec, "Decisions: the calls only he can
// make"): plain text, cleaned as a task's are (line breaks made plain, the
// characters that draw nothing taken out, control characters refused), and
// capped so an item fits on one screen. Everything an agent writes is one
// line: a decision is shown as one block of text, and a line break inside a
// part would make it read as another part. His own words keep their breaks.

/** A part of a decision, as refusals name it: "a question" it needs, and "The question" that can be at most so long. */
interface Part {
  a: string;
  the: string;
}

/** One line, trimmed, 1 to `most` characters. Runs of spaces are made one. */
function decisionLine(value: unknown, part: Part, most: number): string {
  if (value === undefined || value === null) throw invalid(`A decision needs ${part.a}.`);
  if (!isText(value)) throw invalid(`${part.the} must be text.`);
  const text = plain(value, part.the).replace(/\s+/g, " ").trim();
  if (text === "") throw invalid(`A decision needs ${part.a}.`);
  if (length(text) > most) throw invalid(`${part.the} can be at most ${most.toLocaleString("en-US")} characters.`);
  return text;
}

/**
 * Letters by the alphabet they come from, so a name can be held to one.
 * Han, kana and Hangul count as one, since Japanese and Korean mix them.
 * Letters any alphabet uses (Unicode's Common and Inherited) and digits,
 * spaces and punctuation count as none.
 */
const ALPHABETS: readonly [string, RegExp][] = [
  ["Latin", /\p{Script=Latin}/u],
  ["Greek", /\p{Script=Greek}/u],
  ["Cyrillic", /\p{Script=Cyrillic}/u],
  ["Armenian", /\p{Script=Armenian}/u],
  ["Georgian", /\p{Script=Georgian}/u],
  ["Hebrew", /\p{Script=Hebrew}/u],
  ["Arabic", /\p{Script=Arabic}/u],
  ["Devanagari", /\p{Script=Devanagari}/u],
  ["Thai", /\p{Script=Thai}/u],
  ["East Asian", /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]/u],
];
const ANY_ALPHABET = /[\p{Script=Common}\p{Script=Inherited}]/u;

/** The alphabets a text's letters come from. */
export function alphabetsOf(text: string): Set<string> {
  const found = new Set<string>();
  for (const ch of text) {
    if (!/\p{L}/u.test(ch) || ANY_ALPHABET.test(ch)) continue;
    found.add(ALPHABETS.find(([, pattern]) => pattern.test(ch))?.[0] ?? "other");
  }
  return found;
}

/**
 * In a name, the four characters UNSEEN keeps for emoji (the two joiners and
 * the two selectors), and characters that draw as a blank but aren't spaces
 * (the Braille blank, U+2800), are refused: with them "Home office" could be
 * written again, reading the same, as another name (security review
 * B36-S3). A name needs no joined emoji. Written with escapes, as UNSEEN is.
 */
const NOT_IN_NAMES = /[\u{200c}\u{200d}\u{fe0e}\u{fe0f}\u{2800}]/u;

/**
 * What a decision is for: one line, at most LIMITS.decisionName characters,
 * folded first (NFKC: look-alike forms such as full-width letters become the
 * plain ones), with its letters from one alphabet. A name that mixes them
 * (Latin and Cyrillic, say) could read as another name it isn't, and so
 * could one with a joiner, a selector or a blank sign in it (NOT_IN_NAMES).
 */
export function decisionName(value: unknown): { name: string; key: string } {
  if (value === undefined || value === null) throw invalid("A decision needs what it is for: a short name, such as the work it belongs to.");
  if (!isText(value)) throw invalid("A decision's name must be text.");
  const folded = plain(value, "A decision's name").normalize("NFKC");
  if (NOT_IN_NAMES.test(folded)) throw invalid("A decision's name can't hold joiners, emoji selectors or blank signs (such as U+2800): write it in plain words.");
  const name = folded.replace(UNSEEN, "").replace(/\s+/g, " ").trim();
  if (name === "") throw invalid("A decision needs what it is for: a short name, such as the work it belongs to.");
  if (length(name) > LIMITS.decisionName) throw invalid(`A decision's name can be at most ${LIMITS.decisionName} characters.`);
  if (alphabetsOf(name).size > 1) throw invalid("A decision's name can't mix alphabets (Latin and Cyrillic letters, say): write it in one.");
  return { name, key: decisionNameKey(name) };
}

/** A name as names are compared: folded, in small letters, with runs of spaces made one. */
export const decisionNameKey = (name: string) => name.normalize("NFKC").toLowerCase().normalize("NFKC").replace(/\s+/g, " ").trim();

export const decisionQuestion = (v: unknown) => decisionLine(v, { a: "a question", the: "The question" }, LIMITS.decisionQuestion);
export const decisionReasonWhy = (v: unknown) =>
  decisionLine(v, { a: "a sentence on why its reason applies (reason_why)", the: "The sentence on why its reason applies (reason_why)" }, LIMITS.decisionReasonWhy);
export const decisionWhatWaits = (v: unknown) => decisionLine(v, { a: "what waits meanwhile (what_waits)", the: "What waits (what_waits)" }, LIMITS.decisionWhatWaits);
export const decisionPickWhy = (v: unknown) => decisionLine(v, { a: "why the pick (pick_why)", the: "Why the pick (pick_why)" }, LIMITS.decisionPickWhy);
/** An agent's line when it confirms, withdraws or closes one. */
export const decisionCloseWhy = (v: unknown) => decisionLine(v, { a: "a line on why, or on what was done (why)", the: "The line on why (why)" }, LIMITS.decisionCloseWhy);

/** One of two or three options: a name, what it means, what it changes. */
export function decisionOption(value: unknown, place: number): { name: string; means: string; changes: string } {
  const fields = onlyFields(value, ["name", "means", "changes"], `Option ${place}`);
  return {
    name: decisionLine(fields.name, { a: `a name for option ${place}`, the: `Option ${place}'s name` }, LIMITS.decisionOptionName),
    means: decisionLine(fields.means, { a: `what option ${place} means (means)`, the: `What option ${place} means` }, LIMITS.decisionOptionMeans),
    changes: decisionLine(fields.changes, { a: `what option ${place} changes (changes)`, the: `What option ${place} changes` }, LIMITS.decisionOptionChanges),
  };
}

/** A web address or a full path is at most this long, as a task's links are. */
const LONGEST_FILE = 2000;

/** Up to LIMITS.decisionFiles full paths (starting with / or ~/) or web addresses (https:// or http://). Nothing or null is none. */
export function decisionFiles(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw invalid("A decision's files must be a list of full paths or web addresses.");
  if (value.length > LIMITS.decisionFiles) throw invalid(`A decision can name at most ${LIMITS.decisionFiles} files or web addresses.`);
  return value.map((file, i) => {
    if (!isText(file)) throw invalid(`File ${i + 1} must be text.`);
    const text = plain(file, `File ${i + 1}`).trim();
    if (/[^\S ]/.test(text)) throw invalid(`File ${i + 1} must be one line.`);
    if (!/^(\/|~\/|https:\/\/|http:\/\/)/i.test(text)) {
      throw invalid(`File ${i + 1} must be a full path (starting with / or ~/) or a web address (starting with https://): "${text}" isn't one.`);
    }
    if (length(text) > LONGEST_FILE) throw invalid(`File ${i + 1} can be at most ${LONGEST_FILE.toLocaleString("en-US")} characters.`);
    return text;
  });
}

/** His words with an answer: up to LIMITS.decisionWords characters, breaks kept. Nothing, null or blank is none (""). */
export function decisionWords(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (!isText(value)) throw invalid("Your words must be text.");
  const text = plain(value, "Your words").trim();
  if (length(text) > LIMITS.decisionWords) throw invalid(`Your words can be at most ${LIMITS.decisionWords.toLocaleString("en-US")} characters.`);
  return text;
}

// How the trail reads: whose words a line holds, and how someone did it.
// Plain functions with no page: the window draws the trail with them
// (index.ts), and the main process uses finishingWords for what Review's
// rows say (src/main/review.ts), so the two never disagree.
//
// The store writes every line in plain words (src/store/open.ts). A note
// (add_trail_line) is all its writer's own words. Marking a task done,
// dropping it and handing it back can carry a note, which the store puts
// after its own words and a colon: "Marked it done: Drafted and saved."
// Everything else on the trail is the app's own words about what happened.
import type { By, Day, Moment, TrailEntry, TrailKind } from "../../store/types.ts";
import { dayLabel } from "../edit/days.ts";
import { dayOfMoment, dayWords, timeWords } from "../lists/words.ts";

/**
 * A moment that has passed, as the open task's pane writes it (Batch 25,
 * F-8): "Today, 9:14 AM", "Yesterday, 7:55 PM", then the date, "Nov 9, 7:55
 * PM", with the year when it isn't this one. Never a bare weekday: in the
 * list a weekday is a day ahead ("Monday" is next Monday), so a day gone by
 * is written so it can't be read as one. One style for the trail, what an
 * agent did, where a waiting task came from, and since when an agent works;
 * the same date as "Done Nov 9" above them.
 */
export function pastWords(moment: Moment, now: Date, locale?: string): string {
  if (Number.isNaN(new Date(moment).getTime())) return "";
  return `${dayWords(dayOfMoment(moment), dayOfMoment(now.toISOString()), locale)}, ${timeWords(moment, locale)}`;
}

/** pastWords inside a sentence: "finished it today, 9:14 AM", "since yesterday, 7:55 PM"; a date keeps its capital. */
export const pastInSentence = (moment: Moment, now: Date, locale?: string): string =>
  pastWords(moment, now, locale).replace(/^(Today|Yesterday)\b/, (w) => w.toLowerCase());

export interface Said {
  /** The app's own words: what happened. "" for a note, which is all its writer's own. */
  app: string;
  /** What its writer said in their own words, or null. */
  own: string | null;
}

/** The app's words before a note, for the kinds of line that can carry one. */
const BEFORE_A_NOTE: Partial<Record<TrailKind, string>> = {
  done: "Marked it done",
  dropped: "Dropped it",
  handed_back: "Handed back to you",
};

/** A trail line, split into the app's words and its writer's own. A line the app itself wrote is all the app's. */
export function splitLine(line: Pick<TrailEntry, "kind" | "text" | "by">): Said {
  if (line.by.kind === "app") return { app: line.text, own: null };
  if (line.kind === "note") return { app: "", own: line.text };
  const lead = BEFORE_A_NOTE[line.kind];
  if (lead !== undefined && line.text.startsWith(`${lead}: `)) return { app: `${lead}.`, own: line.text.slice(lead.length + 2) };
  return { app: line.text, own: null };
}

/**
 * A piece of a "changed" line: the app's own words (spaces included, so the
 * pieces read in a row), a title it quotes, or the old notes it quotes. Whoever wrote a title or notes (a run nobody
 * watched, say) wrote them, so the window sets them apart from the app's
 * words (security review, W-5).
 */
export interface Piece {
  kind: "app" | "title" | "notes";
  text: string;
}

/** How the store starts a line that changes the title (src/store/open.ts): it always comes first on the line. */
const TITLE_START = 'Changed the title from "';
/** The old notes, last on a line: everything after this is what they were. */
const OLD_NOTES = /(?:^| )(?:Changed|Cleared) the notes\. They were: /;

/** The app's words after the title, with the old notes last, or null if they aren't the store's. Only the old notes can hold a quote mark. */
function afterTheTitle(rest: string): Piece[] | null {
  const at = rest.search(OLD_NOTES);
  const words = at < 0 ? rest : rest.slice(0, at);
  if (words.includes('"')) return null;
  const pieces: Piece[] = words === "" ? [] : [{ kind: "app", text: words }];
  if (at >= 0) {
    const lead = OLD_NOTES.exec(rest.slice(at))![0];
    pieces.push({ kind: "app", text: lead.trimEnd() }, { kind: "notes", text: rest.slice(at + lead.length) });
  }
  return pieces;
}

/**
 * A "changed" line in pieces, given the title the task had right after it
 * (null if not known). The store writes 'Changed the title from "OLD" to
 * "NEW".' and a title may hold quote marks, so the line alone can't say
 * where a title ends: knowing NEW, there is one place it can, unless the
 * titles were made to look like the line. Then everything after the app's
 * first words is set apart. Also gives the title before the change (OLD), so
 * the trail can read its older lines the same way.
 */
export function changedPieces(text: string, titleAfter: string | null): { pieces: Piece[]; titleBefore: string | null } {
  if (!text.startsWith(TITLE_START)) return { pieces: afterTheTitle(text) ?? [{ kind: "app", text }], titleBefore: titleAfter };
  const lead: Piece = { kind: "app", text: "Changed the title from " };
  if (titleAfter !== null) {
    const tail = `" to "${titleAfter}".`;
    const fits: { before: string; rest: Piece[] }[] = [];
    for (let at = text.indexOf(tail, TITLE_START.length); at >= 0; at = text.indexOf(tail, at + 1)) {
      const rest = afterTheTitle(text.slice(at + tail.length));
      if (rest !== null) fits.push({ before: text.slice(TITLE_START.length, at), rest });
    }
    if (fits.length === 1) {
      const { before, rest } = fits[0]!;
      const pieces: Piece[] = [lead, { kind: "title", text: before }, { kind: "app", text: " to " }, { kind: "title", text: titleAfter }, { kind: "app", text: "." }, ...rest];
      return { pieces, titleBefore: before };
    }
  }
  return { pieces: [lead, { kind: "title", text: text.slice(TITLE_START.length - 1) }], titleBefore: null };
}

/**
 * The one line an old copy of the notes is folded under on the trail
 * (Batch 24, item 2): a line of its own with words in it (Batch 25, F-9; Batch
 * 24's other option), so the person can tell the copies apart; the pane cuts
 * it with "…" where it is longer than the line. Never more than the first
 * 200 characters: the rest would only be cut. "The notes before" when they
 * held only spaces. The old text itself is only shown once the fold is opened.
 */
export function foldWords(notes: string, after?: string): string {
  const lines = wordLines(notes);
  if (lines.length === 0) return "The notes before";
  // Named where it differs from the notes that replaced it (reviewer, R-3):
  // notes that grew line by line all start the same, so the first line alone
  // named every copy alike. The first line of this copy that the next one
  // changed, or, where the next one only added lines, the line this copy
  // ended on. The first line when they differ there, as before.
  let shown = lines[0]!;
  if (after !== undefined) {
    const next = wordLines(after);
    const at = lines.findIndex((line, i) => line !== next[i]);
    shown = lines[at < 0 ? lines.length - 1 : at]!;
  }
  return [...shown].slice(0, 200).join("");
}

/** The lines of some notes that have words in them, trimmed. */
const wordLines = (notes: string) => notes.split("\n").map((line) => line.trim()).filter((line) => line !== "");

const sameBy = (a: By, b: By) => a.kind === b.kind && a.sessionId === b.sessionId && a.agent === b.agent;

/**
 * What the agent said it did on a task it finished or dropped, in its own
 * words: the note it left on finishing, else the last note it wrote on the
 * trail. Null when it said nothing, or when no agent finished it.
 */
export function finishingWords(trail: readonly TrailEntry[]): string | null {
  const end = trail.findLast((line) => line.kind === "done" || line.kind === "dropped");
  if (!end || end.by.kind === "you" || end.by.kind === "app") return null;
  const own = splitLine(end).own;
  if (own !== null) return own;
  return trail.findLast((line) => line.kind === "note" && sameBy(line.by, end.by))?.text ?? null;
}

/**
 * How someone did something, after their name on a trail line: "nobody
 * watching", "at the command line". "" when there is nothing to add (you in
 * the window, a session you started from the window, "Your session", the
 * app itself). Never a session's number: you never see those
 * anywhere else (Batch 10, F-39). The name's tooltip says the rest.
 */
export function howWords(by: By): string {
  switch (by.kind) {
    case "you":
      // An answer to a decision a session you opened recorded from your words (Batch 37).
      return by.via === "command line" ? "at the command line" : by.via === "connector" ? "through a session" : "";
    case "own session":
      // Its name, "Your session", says it (Batch 26, B-19); the tooltip has the long form.
      return "";
    case "started session":
      return by.attended === false ? "nobody watching" : "";
    case "app":
      return "";
  }
}

/** A day as the store writes it in a line: 2026-11-13. */
const STORED_DAY = /\b(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g;

/** Where the brackets that close a line open, when the line ends in ")." (the app's reason, as the store adds it), or -1. */
function lastBracket(text: string): number {
  if (!text.endsWith(").")) return -1;
  let depth = 0;
  for (let i = text.length - 2; i >= 0; i--) {
    if (text[i] === ")") depth++;
    else if (text[i] === "(" && --depth === 0) return i;
  }
  return -1;
}

/**
 * The app's own words on a trail line as the person would say them (Batch 10,
 * F-39): days as the window writes them ("Fri, Nov 13"), no session numbers
 * ("Writer's session ended", not "Session S-4 (Writer) ended"), "it" for this
 * task rather than its number, and no brackets inside brackets: the reason
 * the app gives in brackets becomes a sentence of its own when it has
 * brackets of its own. Only what the window shows: the trail keeps its words.
 * Never for anyone's own words (a title, notes, an agent's note).
 */
export function appWords(text: string, by: By, task: { ref: string }, today: Day): string {
  const ref = task.ref.replace(/[^A-Za-z0-9-]/g, "");
  let words = text
    .replace(STORED_DAY, (day) => dayLabel(day, today))
    .replace(/^Session S-\d+ \(([^()]+)\)/, "$1's session")
    .replace(/ in session S-\d+/g, "")
    .replace(new RegExp(`\\bbefore ${ref} was done\\b`, "g"), "before it was done");
  if (by.kind === "app") {
    const open = lastBracket(words);
    const inner = open < 0 ? "" : words.slice(open + 1, -2);
    if (inner.includes("(")) words = `${words.slice(0, open).trimEnd()}. ${inner[0]!.toUpperCase()}${inner.slice(1)}.`;
  }
  return words;
}

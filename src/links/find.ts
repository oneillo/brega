// Finding the links in a task's notes (Batch 9, item 8), and judging the web
// addresses among them. A task's words can come from an agent, an email or a
// web page, so no link is trusted: a stretch of the notes is a link only if
// it is a plain web address that goes where it reads, or the full path of a
// file the main process says may open (src/links/files.ts). Everything else
// stays plain text.
//
// The rules, each with its test in tests/links-find.test.ts:
// - Web addresses start with https:// or http://. No other scheme is looked
//   for at all (file:, javascript:, data:, app schemes, x- callbacks...).
// - A link's text is exactly where it goes, as written. A Markdown label
//   ("[the spec](https://...)") stays plain text beside it, so the person never sees
//   only a label someone else wrote.
// - An address is refused when its text and where it goes could differ: a
//   name and password before the host ("https://bank.com@evil.com"), a host
//   that isn't plain letters, digits, dots and hyphens as written (look-alike
//   letters from other alphabets, %-codes, numbers the browser reads as
//   another address), a backslash (read as a slash), or a character that
//   draws nothing or turns text around (the store takes those out of new
//   text, but text stored before Batch 5 may still hold them).
// - A path starts with / or ~/ and nothing else: ~ is your home folder. A
//   relative path ("notes/plan.md", "./plan.md") or another user's ~ gets no
//   link, as a task has no folder of its own to read it from.
// - A path with spaces is found only when it is alone on its line, which the
//   connector asks agents to do (src/connector/tools.ts).
// - It never throws, and its time grows in step with the notes' length,
//   whatever they hold: it runs in the main process on every redraw of the
//   open task, and its words may be anyone's. A run longer than the longest
//   link (and one mark after it) is passed over whole, each run is read once,
//   and a line is tried whole as a path only when it can be one.
//
// No DOM and no Node here: the main process uses it to build a task's links
// and to check a click, and the window may use the types and helpers.

/** One link in the notes. */
export interface Found {
  kind: "web" | "file";
  /** Where it is in the notes: the characters from `start` up to `end`. */
  start: number;
  end: number;
  /** Those characters, exactly as written. */
  text: string;
  /** Where it goes, whole: the web address as the browser gets it, or the file's full path. */
  target: string;
  /** Alone on its line, a list mark and wrapping marks aside: it also gets a button. */
  ownLine: boolean;
}

/** Says whether a path as written is a file that may open: its full path, or null. */
export type PathJudge = (written: string) => string | null;

/** The most links one task's notes give. The rest stay text. */
export const MOST_LINKS = 100;
/** The most paths looked at on disk for one task's notes, links or not. */
export const MOST_PATHS = 200;
/** The longest web address that is a link. */
export const LONGEST_ADDRESS = 2000;
/** The longest path that is a link (the Mac's own limit). */
export const LONGEST_PATH = 1024;
/** The most buttons at the top of a task. */
export const MOST_BUTTONS = 3;

/**
 * Characters a link may not hold: controls, characters that draw nothing or
 * set the way text runs, private and unassigned ones, and line or paragraph
 * separators. Written with escapes and classes, so this file holds none.
 */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;

/** A web address begins here: http:// or https://, in any case. */
const WEB_START = /https?:\/\//iy;
/** What ends a web address: a space, or a mark that never belongs in one as written. */
const WEB_STOP = /[\s<>"`[\]]/u;
/** What ends a path in running text. */
const PATH_STOP = /[\s<>"`|]/u;
/** What may come just before a path: nothing, a space, or an opening mark. */
const BEFORE_PATH = /[\s(["'<`*]/u;
/** What may not come just before a web address: a letter, digit or part of a word (so "xhttps://" isn't one). */
const BEFORE_WEB_NOT = /[\p{L}\p{N}+.\-_]/u;
/** Marks at the end that end a sentence, not the link. */
const TRAILING = /^[.,;:!?'"*]$/u;
/** A list mark at the start of a line: "- ", "* ", "+ ", "• ", "1. ", "1) ". */
const LIST_MARK = /^\s*(?:[-*+•]|\d{1,3}[.)])\s+/u;
/** What may stand before a link alone on its line, after a list mark: wrapping marks, or a Markdown label. */
const OWN_BEFORE = /^(?:\[[^\]]*\]\(|[<`*(]{0,3})$/u;
/** What may stand after it: closing marks and one full stop or the like. */
const OWN_AFTER = /^[>`*)]{0,3}[.,;:]?\s*$/u;

const hidden = (text: string) => HIDDEN.test(text);

/** Where the run of characters from `at` ends: at the first one `stop` matches, or the line's end. */
function runEnd(line: string, at: number, stop: RegExp): number {
  let end = at;
  while (end < line.length && !stop.test(line[end]!)) end++;
  return end;
}

/** Each closing bracket, and the one that opens it. */
const OPENS: Readonly<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };

/**
 * The run without the marks after it that end a sentence or close a bracket
 * it never opened. The brackets are counted once, so a run with thousands of
 * marks after it costs no more than reading it.
 */
function trimEnd(run: string): string {
  const counts: Record<string, number> = { "(": 0, ")": 0, "[": 0, "]": 0, "{": 0, "}": 0 };
  for (const char of run) if (Object.hasOwn(counts, char)) counts[char]!++;
  let end = run.length;
  while (end > 0) {
    const last = run[end - 1]!;
    if (TRAILING.test(last)) end--;
    else if (Object.hasOwn(OPENS, last) && counts[last]! > counts[OPENS[last]!]!) {
      counts[last]!--;
      end--;
    } else break;
  }
  return run.slice(0, end);
}

/**
 * Where a web address as written goes, or null when it isn't one the person may
 * click: only https and http, its host exactly as written (plain letters,
 * digits, dots and hyphens, and a port), no name or password before it, no
 * backslash or other mark a browser reads in its own way, nothing hidden.
 */
export function webTarget(written: string): string | null {
  if (written.length > LONGEST_ADDRESS || hidden(written) || /[\\{}|^]/.test(written)) return null;
  const parts = /^(https?):\/\/([^/?#]*)/i.exec(written);
  if (!parts) return null;
  let url: URL;
  try {
    url = new URL(written);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username !== "" || url.password !== "") return null;
  // The host as written is the host it goes to: no letters from other
  // alphabets turned into "xn--" codes, no %-codes, no numbers read as
  // another address, no port the browser drops.
  if (parts[2]!.toLowerCase() !== url.host) return null;
  if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9.])?(:\d{1,5})?$/.test(url.host)) return null;
  return url.href;
}

/** The line's text with its list mark taken off, and where what is left starts. */
function withoutListMark(line: string): { text: string; at: number } {
  const mark = LIST_MARK.exec(line);
  const at = mark ? mark[0].length : 0;
  return { text: line.slice(at), at };
}

/** Whether a link at `start` to `end` of its line is alone on it, its list mark ending at `at`. */
function aloneOnLine(line: string, at: number, start: number, end: number): boolean {
  if (start < at) return false;
  // What comes after first: only the last link on a line can pass it.
  return OWN_AFTER.test(line.slice(end)) && OWN_BEFORE.test(line.slice(at, start).trimStart());
}

/**
 * A path that may have spaces in it: the whole of `rest` (a line without its
 * list mark), but for wrapping marks around it and spaces after it. Null when
 * it can't be one: it doesn't start with / or ~/, it holds no space, or it is
 * longer than a path can be.
 */
function wholeLinePath(rest: string): { text: string; at: number } | null {
  const open = rest.startsWith("**") ? 2 : rest.startsWith("`") || rest.startsWith("<") ? 1 : 0;
  if (!rest.startsWith("/", open) && !rest.startsWith("~/", open)) return null;
  let end = rest.trimEnd().length;
  if (rest.endsWith("**", end)) end -= 2;
  else if (rest.endsWith("`", end) || rest.endsWith(">", end)) end -= 1;
  if (end - open > LONGEST_PATH || end <= open) return null;
  const text = rest.slice(open, end);
  return /\s/u.test(text) ? { text, at: open } : null;
}

/**
 * The links in `notes`, in order, none overlapping: web addresses that pass
 * webTarget, and paths `judgePath` gives a file for. At most MOST_LINKS.
 */
export function findLinks(notes: string, judgePath: PathJudge): Found[] {
  const found: Found[] = [];
  let pathsTried = 0;
  const judge = (written: string): string | null => {
    if (written.length > LONGEST_PATH || hidden(written) || pathsTried >= MOST_PATHS) return null;
    pathsTried++;
    return judgePath(written);
  };

  let offset = 0;
  for (const line of notes.split("\n")) {
    const lineStart = offset;
    offset += line.length + 1;
    if (found.length >= MOST_LINKS) break;
    const { text: rest, at } = withoutListMark(line);
    const add = (kind: Found["kind"], start: number, text: string, target: string) => {
      const end = start + text.length;
      found.push({ kind, start: lineStart + start, end: lineStart + end, text, target, ownLine: aloneOnLine(line, at, start, end) });
    };

    // A path alone on its line may have spaces in it: the whole line is tried first.
    const whole = wholeLinePath(rest);
    if (whole) {
      const target = judge(whole.text);
      if (target) {
        add("file", at + whole.at, whole.text, target);
        continue;
      }
    }

    let i = 0;
    while (i < line.length && found.length < MOST_LINKS) {
      const before = i > 0 ? line[i - 1]! : "";
      WEB_START.lastIndex = i;
      if (WEB_START.test(line) && !BEFORE_WEB_NOT.test(before)) {
        const end = runEnd(line, i, WEB_STOP);
        if (end - i <= LONGEST_ADDRESS + 1) {
          const text = trimEnd(line.slice(i, end));
          const target = webTarget(text);
          if (target) add("web", i, text, target);
        }
        i = Math.max(end, i + 1);
        continue;
      }
      const startsPath = line[i] === "/" || (line[i] === "~" && line[i + 1] === "/");
      if (startsPath && (before === "" || BEFORE_PATH.test(before))) {
        const end = runEnd(line, i, PATH_STOP);
        if (end - i <= LONGEST_PATH + 1) {
          const text = trimEnd(line.slice(i, end));
          const target = text.length > 1 ? judge(text) : null;
          if (target) add("file", i, text, target);
        }
        i = Math.max(end, i + 1);
        continue;
      }
      i++;
    }
  }
  return found;
}

/**
 * The links that get a button at the top of the task: the ones alone on
 * their line, once each, in order, at most MOST_BUTTONS. A link inside a
 * sentence stays a link in the notes only, so a long note with many sources
 * doesn't fill the top of the task.
 */
export function buttonsFor<T extends Pick<Found, "target" | "ownLine">>(links: readonly T[]): T[] {
  const out: T[] = [];
  for (const link of links) {
    if (!link.ownLine || out.some((b) => b.target === link.target)) continue;
    out.push(link);
    if (out.length === MOST_BUTTONS) break;
  }
  return out;
}

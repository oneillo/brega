// Which files a link in a task's notes may open (Batch 9, item 8). A file
// opens for reading, by the app that owns its kind, as a double click in
// Finder would: so a file Finder would run must never get a link. Finder
// runs far more kinds than anyone remembers (apps and every other bundle,
// scripts, command files, installers, workflows, disk images, shortcuts that
// point elsewhere, settings files that run a command, web pages that run
// their own code...). So this is a list of the documents that may open, and
// every other kind is refused, with these checks on top, each made again at
// the click (the file may have changed since the notes were drawn):
// - it is there, and it is a file: not a folder (an app is a folder), not a
//   device, and not a link to somewhere else (a symbolic link, or a Finder
//   alias, which is a file whose content says where it points);
// - no one may run it: none of its "run" permissions is set;
// - its name ends in a kind on the list below, in any case.
// Folders above it may be links (the owner's knowledge base is one): the file itself
// is what is judged and opened.
//
// A file can also carry its own choice of app (Get Info's "Open with", kept on
// the file as an attribute), and `open <path>` follows it. hasOwnApp looks for
// it with the Mac's own xattr, at the click only (Batch 17, item 5).
//
// Node only (no Electron), so the tests run it directly.

import { execFile } from "node:child_process";
import { closeSync, lstatSync, openSync, readSync, statSync } from "node:fs";
import { extname, posix } from "node:path";
import { APP_NAME } from "../name.ts";

/**
 * The kinds that open, by the ending of the name: documents the Mac opens to
 * be read or edited, never run. Not on it, among others: web pages (.html,
 * .svg: they run their own code in the browser), Office files that can hold
 * macros (.doc, .xls, .ppt, .docm...), archives and disk images (they unpack
 * or mount other files, apps among them), calendar, contact and font files
 * (opening one adds it to the Mac), sounds (Music, the Mac's own app for
 * them, can add one to your library as it opens it), and anything without an
 * ending.
 */
export const DOCUMENTS: Readonly<Record<string, string>> = {
  md: "Markdown",
  markdown: "Markdown",
  txt: "text",
  text: "text",
  rtf: "text",
  log: "text",
  csv: "table",
  tsv: "table",
  json: "data",
  yaml: "data",
  yml: "data",
  pdf: "PDF",
  png: "picture",
  jpg: "picture",
  jpeg: "picture",
  gif: "picture",
  heic: "picture",
  tif: "picture",
  tiff: "picture",
  webp: "picture",
  docx: "Word",
  xlsx: "Excel",
  pptx: "PowerPoint",
  pages: "Pages",
  numbers: "Numbers",
  mp4: "video",
  mov: "video",
};

/** The kind of a file by its name ("md"), or null when it has none on the list. */
export function documentKind(path: string): string | null {
  const ending = extname(path).slice(1).toLowerCase();
  return ending !== "" && Object.hasOwn(DOCUMENTS, ending) ? ending : null;
}

export const isMarkdown = (path: string) => DOCUMENTS[documentKind(path) ?? ""] === "Markdown";

/**
 * The full path a path as written names: "~/" is your home folder, and "/"
 * starts a full path. Anything else is null: a relative path, another user's
 * "~", and a path that reads one way and goes another (a "." or ".." step, a
 * doubled or trailing slash). With no home folder (a test that names none),
 * "~/" names nothing.
 */
export function fullPath(written: string, home: string | null): string | null {
  let path: string;
  if (written.startsWith("~/")) {
    const root = home?.replace(/\/+$/, "") ?? "";
    if (!root.startsWith("/")) return null;
    path = root + written.slice(1);
  }
  else if (written.startsWith("/")) path = written;
  else return null;
  if (path.endsWith("/") || path.includes("//") || path.split("/").some((step) => step === "." || step === "..")) return null;
  if (posix.normalize(path) !== path || !posix.isAbsolute(path)) return null;
  return path;
}

/** Whether the file may open now, or why not, in a few words to end "That file ..." */
export type Verdict = { ok: true } | { ok: false; why: string };

/** How a Finder alias starts: the bookmark that says where it points ("book", four bytes, "mark"). */
const isBookmark = (start: string) => start.slice(0, 4) === "book" && start.slice(8, 12) === "mark";

/** The first bytes of a file. */
function firstBytes(path: string, n: number): string {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(n);
    const read = readSync(fd, buffer, 0, n, 0);
    return buffer.subarray(0, read).toString("latin1");
  } finally {
    closeSync(fd);
  }
}

/** The size of the file's resource fork, where an older alias keeps where it points (0 when it has none). */
function resourceFork(path: string): number {
  try {
    return statSync(`${path}/..namedfork/rsrc`).size;
  } catch {
    return 0;
  }
}

/** Why a file can't open when there is none at its path. */
export const MISSING = "isn't there";

/** Whether a full path is a file a link may open now: a document on the list, and nothing that runs or points elsewhere. */
export function judgeFile(path: string): Verdict {
  let info;
  try {
    info = lstatSync(path);
  } catch {
    return { ok: false, why: MISSING };
  }
  if (info.isSymbolicLink()) return { ok: false, why: "is a link to another file" };
  if (info.isDirectory()) return { ok: false, why: "is a folder, or an app" };
  if (!info.isFile()) return { ok: false, why: "isn't a document" };
  if (documentKind(path) === null) return { ok: false, why: `isn't a kind of document ${APP_NAME} opens` };
  if ((info.mode & 0o111) !== 0) return { ok: false, why: "is set to run as a program" };
  try {
    if (resourceFork(path) > 0 || isBookmark(firstBytes(path, 12))) return { ok: false, why: "is a shortcut to another file" };
  } catch {
    return { ok: false, why: "can't be read" };
  }
  return { ok: true };
}

/** The Mac's own program for a file's attributes (every Mac has it: nothing to install). */
export const XATTR = "/usr/bin/xattr";
/** The attribute where Get Info's "Open with" keeps a file's own choice of app. */
export const OPEN_WITH = "com.apple.LaunchServices.OpenWith";

/**
 * Whether the file at full path `path` has its own choice of app: true or
 * false, or null when that couldn't be told (the file is gone, or xattr didn't
 * answer). xattr gets the path as one argument of a list, never through a
 * shell, and lists the names of the file's attributes, one a line.
 */
export function hasOwnApp(path: string, program: string = XATTR): Promise<boolean | null> {
  return new Promise((resolve) => {
    execFile(program, [path], { timeout: 5_000, maxBuffer: 1 << 20 }, (error, stdout) => {
      resolve(error ? null : String(stdout).split("\n").includes(OPEN_WITH));
    });
  });
}

// The main process's side of links in a task's notes (Batch 9, item 8): the
// links a task's details show, and opening one when the person clicks it.
//
// Nothing here opens anything by itself. The one way in is the window's
// openLink (contract.ts), which the bridge sends only while the person's own click or
// key press is in effect (preload.ts). The connector, the command line and
// the menu have no way to it. At the click, everything is checked again from
// the store and the disk, never from what the window sends:
// - the task is the person's to read and isn't waiting for their OK (its links stay off
//   until they approve it);
// - no run nobody watched changed it since the person last edited it in the window
//   or reopened it (src/links/unwatched.ts, F12);
// - the address or path the person clicked is still a link in its notes now;
// - a file is still one that may open (src/links/files.ts);
// - a file that `open` would send to an app of its own choosing (Get Info's
//   "Open with") is refused, unless it goes to Corillo by name (Batch 17, item 5).
// Then one call of `open` (/usr/bin/open, or a test's stand-in), with its
// arguments as a list, never through a shell:
// - a web address: `open -u <address>`, to the person's browser;
// - a Markdown file: `open -a /Applications/Corillo.app <path>` when Corillo
//   is installed, else as any other file;
// - any other file: `open <path>`, the Mac's own app for its kind.
// Every path is a full one (it starts with "/"), so `open` never reads one
// as an option.
//
// Node only (no Electron), so the tests run it with a stand-in for `open`.

import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { basename } from "node:path";
import { findLinks, type Found, type PathJudge } from "../links/find.ts";
import { documentKind, fullPath, hasOwnApp, isMarkdown, judgeFile, MISSING } from "../links/files.ts";
import { changedByRunSinceYou, LINKS_OFF_WHY } from "../links/unwatched.ts";
import { openCommand, SetupMissing } from "../launch/setup.ts";
import { APP_NAME } from "../name.ts";
import { decisionWithTrail } from "../store/decide.ts";
import { StoreError, type Decision, type Store, type TrailEntry } from "../store/index.ts";
import { underTest } from "../under-test.ts";
import type { ActionResult, Link } from "../window/contract.ts";
import { isId, YOU } from "./you.ts";

/** Where Corillo is installed, when it is. */
export const CORILLO_APP = "/Applications/Corillo.app";
/** Under the test runner only: where the test's Corillo is (a folder that is there, or not). */
export const CORILLO_ENV = "TASKS_CORILLO";
/**
 * Under the test runner only: the folder "~/" names. Without it, "~/" names
 * nothing in a test, so no test depends on, or looks at, the person's own files.
 */
export const LINKS_HOME_ENV = "TASKS_LINKS_HOME";

/** How long `open` may take before the click is given up on. */
const OPEN_WAIT_MS = 10_000;

/** What opening needs to know about this Mac, looked up at each click. */
export interface LinkPlaces {
  /** The person's home folder, which "~/" names. Null in a test that names none. */
  home: string | null;
  /** Corillo's app, or null when it isn't installed. */
  corillo: string | null;
  /** The `open` program. Throws SetupMissing when a test forgot its stand-in. */
  open: () => string;
  /** The program that looks for a file's own choice of app. Only a test sets it: the Mac's xattr otherwise. */
  xattr?: string;
}

/**
 * This Mac's places. Corillo is /Applications/Corillo.app, and "~/" the person's home
 * folder. Under the test runner each is only what the test sets, so a test
 * never opens the real Corillo or depends on the person's files, and the installed
 * app takes no setting for either.
 */
export function linkPlaces(env: NodeJS.ProcessEnv = process.env): LinkPlaces {
  const test = underTest(env);
  const place = test ? env[CORILLO_ENV] : CORILLO_APP;
  let corillo: string | null = null;
  try {
    if (place && statSync(place).isDirectory()) corillo = place;
  } catch {
    // Not installed.
  }
  const home = test ? (env[LINKS_HOME_ENV] ?? null) : env.HOME || homedir();
  return { home, corillo, open: () => openCommand(env) };
}

/** A full path as the person reads it: their home folder as "~". Nothing else is left out. */
export function shownPath(path: string, home: string | null): string {
  const root = home?.replace(/\/+$/, "") ?? "";
  return root !== "" && path.startsWith(`${root}/`) ? `~${path.slice(root.length)}` : path;
}

/** A found link as the window gets it. */
function asLink(found: Found, places: LinkPlaces, gone: boolean): Link {
  const file = found.kind === "file";
  return {
    kind: found.kind,
    start: found.start,
    end: found.end,
    target: found.target,
    shown: file ? shownPath(found.target, places.home) : found.text,
    app: file && isMarkdown(found.target) && places.corillo !== null ? "Corillo" : null,
    ownLine: found.ownLine,
    ...(gone ? { gone: true } : {}),
  };
}

/**
 * The links in a task's notes, as its details show them: none while it waits
 * for the person's OK. Whatever goes wrong while finding them, the task still opens,
 * with its notes as plain text: no links, never no task.
 */
export function linksOf(task: { notes: string; waitingForOk: boolean }, places: LinkPlaces = linkPlaces()): Link[] {
  if (task.waitingForOk || task.notes === "") return [];
  try {
    // A document named on a line of its own that isn't there any more is kept,
    // marked gone, so the window can say so (Batch 25, F-16; reviewer, R-8):
    // judged on the same look at the disk as every path, and never opened.
    const gone = new Set<string>();
    const judge: PathJudge = (written) => {
      const path = fullPath(written, places.home);
      if (path === null) return null;
      const verdict = judgeFile(path);
      if (verdict.ok) return path;
      if (verdict.why !== MISSING || documentKind(path) === null) return null;
      gone.add(path);
      return path;
    };
    return findLinks(task.notes, judge)
      .filter((found) => !gone.has(found.target) || (found.kind === "file" && found.ownLine))
      .map((found) => asLink(found, places, found.kind === "file" && gone.has(found.target)));
  } catch (e) {
    console.error(e);
    return [];
  }
}

/**
 * The links a task's details carry, and whether a run nobody watched has
 * them off (F12): then none, and `linksOff` is true when its notes have any,
 * so the window can say why they don't show. `trail` is the task's own.
 */
export function detailLinks(
  task: { notes: string; waitingForOk: boolean },
  trail: readonly Pick<TrailEntry, "by" | "kind">[],
  places: LinkPlaces = linkPlaces(),
): { links: Link[]; linksOff: boolean } {
  const links = linksOf(task, places);
  // A gone file opens nothing, so it is no link to turn off.
  if (links.some((link) => link.gone !== true) && changedByRunSinceYou(trail)) return { links: [], linksOff: true };
  return { links, linksOff: false };
}

/** Said when a file is set to open in an app of its own (Batch 17, item 5). */
export const OWN_APP_WORDS = `This file is set to open in an app of its own, so ${APP_NAME} won't open it. Open it from Finder.`;

/** Said when the Mac gave no answer about the file's own choice of app: the check failed, not the file (review B17-R6). */
export const cantCheckWords = (name: string): string => `${APP_NAME} couldn't check how ${name} is set to open, so it won't open it. Open it from Finder.`;

const refuse = (message: string): ActionResult => ({ ok: false, code: "invalid", message });

/** Runs `open` with these arguments, as a list. Resolves with what went wrong, or null. */
function runOpen(program: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(program, args, { timeout: OPEN_WAIT_MS }, (error) => resolve(error ? error.message : null));
  });
}

/**
 * Open the link `target` in task `id`'s notes, for the person's click in the window.
 * `target` is a link's own target, as linksOf gave it: anything that isn't a
 * link in the task's notes now is refused, whatever the window sends.
 */
export async function openLink(store: Store, id: unknown, target: unknown, places: LinkPlaces = linkPlaces()): Promise<ActionResult> {
  if (!isId(id)) return refuse("That isn't a task.");
  if (typeof target !== "string" || target === "" || target.length > 4096) return refuse("That isn't a link.");
  let task;
  try {
    task = store.getTask(YOU, id);
  } catch (e) {
    if (e instanceof StoreError) return refuse("That task isn't there.");
    throw e;
  }
  if (task.waitingForOk) return refuse("This task waits for your OK. Its links work once you approve it.");
  if (changedByRunSinceYou(store.trail(YOU, id))) return refuse(LINKS_OFF_WHY);

  // The link as the notes have it now. A path counts only if it names this
  // very file: whether the file may open is asked next, so the person is told why not.
  const sameFile: PathJudge = (written) => (fullPath(written, places.home) === target ? target : null);
  const link = findLinks(task.notes, sameFile).find((found) => found.target === target);
  if (!link) return refuse("That link isn't in the task's notes any more.");

  return openFound(link, places);
}

/**
 * Open a link already checked to be the one the person clicked: `open`
 * once, with its arguments as a list. A file is judged again here, as it is
 * on disk now. Shared by a task's links and a decision's files.
 */
async function openFound(link: Pick<Found, "kind" | "target">, places: LinkPlaces): Promise<ActionResult> {
  let args: string[];
  if (link.kind === "web") {
    args = ["-u", link.target];
  } else {
    const verdict = judgeFile(link.target);
    // A file that is gone can't be found, which is not a choice: said as such (Batch 10, F-30). The rest are refusals.
    if (!verdict.ok && verdict.why === "isn't there") return refuse(`Can't find ${basename(link.target)}. It may have moved.`);
    if (!verdict.ok) return refuse(`${APP_NAME} won't open ${basename(link.target)}: it ${verdict.why}.`);
    const toCorillo = isMarkdown(link.target) && places.corillo !== null;
    // Sent to Corillo by name, a file's own choice of app plays no part. Otherwise `open` would follow it.
    if (!toCorillo) {
      const own = await hasOwnApp(link.target, places.xattr);
      if (own === null) return refuse(cantCheckWords(basename(link.target)));
      if (own) return refuse(OWN_APP_WORDS);
    }
    args = toCorillo ? ["-a", places.corillo!, link.target] : [link.target];
  }

  let program: string;
  try {
    program = places.open();
  } catch (e) {
    if (e instanceof SetupMissing) return { ok: false, code: "failed", message: e.message };
    throw e;
  }
  const failed = await runOpen(program, args);
  if (failed !== null) {
    console.error(failed);
    return { ok: false, code: "failed", message: link.kind === "web" ? "The Mac couldn't open the page." : `The Mac couldn't open ${basename(link.target)}.` };
  }
  return { ok: true };
}

// A decision's files (Batch 36) ----------------------------------------------------

/**
 * One of a decision's files as the person clicks it: the path or address
 * alone, judged by the same rules as a link alone on its line in a task's
 * notes (src/links/). Null when it isn't one that may open; `gone` for a
 * document that isn't there any more.
 */
function fileLink(written: string, places: LinkPlaces): { found: Found; gone: boolean } | null {
  let gone = false;
  const judge: PathJudge = (text) => {
    const path = fullPath(text, places.home);
    if (path === null) return null;
    const verdict = judgeFile(path);
    if (verdict.ok) return path;
    if (verdict.why !== MISSING || documentKind(path) === null) return null;
    gone = true;
    return path;
  };
  const trimmed = written.trim();
  const found = findLinks(trimmed, judge).find((f) => f.ownLine && f.start === 0 && f.end === trimmed.length);
  return found ? { found, gone: found.kind === "file" && gone } : null;
}

/**
 * A decision's files as its opened view shows them: each a button, unless it
 * came from a run nobody watched (then all are plain words, with no buttons),
 * or the file is one that may not open (plain words) or is gone (marked so).
 */
export function decisionFiles(decision: Pick<Decision, "files" | "unwatched">, places: LinkPlaces = linkPlaces()): { shown: string; link: Link | null }[] {
  return decision.files.map((written) => {
    if (decision.unwatched) return { shown: written, link: null };
    try {
      const judged = fileLink(written, places);
      if (!judged) return { shown: written, link: null };
      const link = asLink(judged.found, places, judged.gone);
      return { shown: link.shown, link };
    } catch (e) {
      console.error(e);
      return { shown: written, link: null };
    }
  });
}

/** Said when a decision's file is clicked and it came from a run nobody watched (its files are words only). */
export const UNWATCHED_FILES = "This decision came from a run nobody watched, so its files don't open from here. Open them from Finder or your browser if you trust them.";

/**
 * Open one of decision `id`'s files, for the person's click in the window.
 * Checked again from the store and the disk: the decision is there, it
 * didn't come from a run nobody watched, and `target` is one of its files now.
 */
export async function openDecisionFile(store: Store, id: unknown, target: unknown, places: LinkPlaces = linkPlaces()): Promise<ActionResult> {
  if (!isId(id)) return refuse("That isn't a decision.");
  if (typeof target !== "string" || target === "" || target.length > 4096) return refuse("That isn't a file or a page.");
  const found = decisionWithTrail(store, YOU, id);
  if (!found) return refuse("That decision isn't there any more.");
  if (found.decision.unwatched) return refuse(UNWATCHED_FILES);
  // Its files now, judged as they were for the button; a path counts only if it names this very file.
  const same: PathJudge = (text) => (fullPath(text, places.home) === target ? target : null);
  const link = found.decision.files
    .map((written) => written.trim())
    .flatMap((written) => findLinks(written, same).filter((f) => f.ownLine && f.start === 0 && f.end === written.length))
    .find((f) => f.target === target);
  if (!link) return refuse("That file isn't one of the decision's any more.");
  return openFound(link, places);
}

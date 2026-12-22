// The trail, in the detail pane's #detail-trail (spec, "What a task holds"):
// every line oldest first, each with who did it (you, or which agent, and
// whether anyone watched), when, and what. Someone's own words (an agent's notes, and
// the note it left on finishing) are set apart from the app's own lines, in
// a block of their own in the agent's colour. So are the titles and old
// notes a change line quotes (security review, W-5): a title set apart in
// the line, old notes in a block under it, folded under one line until
// opened (Batch 24, item 2: forty edits of long notes made the pane 77
// screens long). Only the window folds them: the trail itself keeps every
// copy whole, for agents and the command line too. The app's own words read as the person
// would say them: days as the window writes them, no session numbers, no
// brackets inside brackets (Batch 10, F-39; words.ts, appWords). Only what
// shows: the trail itself keeps its words. The words are in words.ts, the
// look in trail.css.
//
// Read-only: nothing in the window changes the trail. Everything on it is put
// in the page as text (textContent), never as HTML: an agent may have written it.
import type { Day } from "../../store/types.ts";
import type { TrailEntry } from "../../window/contract.ts";
import { make } from "../edit/dom.ts";
import { agentColour, byName, byWords, dayOfMoment, fullTime } from "../lists/words.ts";
import type { Shell } from "../shell/shell.ts";
import { appWords, changedPieces, foldWords, howWords, pastWords, splitLine, type Piece } from "./words.ts";

/** What the app's words need to read as the person would say them: the task's number (it becomes "it"), and today. */
interface Reading {
  ref: string;
  today: Day;
}

/** The colour someone's own words are set apart in: an agent's own, as on the rows. None for you, nor for a session Brega didn't start, whose chip has none (review, R-3). */
function colourOf(line: TrailEntry): string | null {
  if (line.by.kind === "you" || line.by.kind === "app" || line.by.kind === "own session") return null;
  return agentColour(line.by.agent ?? byName(line.by));
}

/**
 * The old notes folds you opened, by the line they are on. One stays open while
 * the same task's trail is drawn again (an agent adds a line); another task
 * starts with every fold closed.
 */
const opened = new Set<number>();
let openedOn: number | null = null;

/** Corillo's chevron, as on the list's group headings: a 12-pixel mark, lines 1.5 pixels wide with round ends. */
function chevron(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 12 12", width: "12", height: "12", fill: "none", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: "trail-fold-chevron" })) {
    svg.setAttribute(k, v);
  }
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "m3.5 4.75 2.5 2.5 2.5-2.5");
  svg.append(path);
  return svg;
}

/**
 * Old notes, folded under their first line (Batch 25, F-9), cut with "…";
 * opened, the same block as always. A native fold, so the keys and VoiceOver
 * know it, by those words. They are someone's own words, so the line sets them
 * apart as the trail sets apart a title it quotes (W-5).
 */
function fold(lineId: number, notes: string, after: string | undefined): HTMLDetailsElement {
  const details = make("details", "trail-fold");
  const summary = make("summary", "trail-fold-line");
  const words = make("span", "trail-fold-words", foldWords(notes, after));
  summary.append(chevron(), words);
  details.append(summary, make("blockquote", "trail-said", notes));
  details.open = opened.has(lineId);
  details.addEventListener("toggle", () => (details.open ? opened.add(lineId) : opened.delete(lineId)));
  return details;
}

/** A change line's pieces: the app's words in the line, titles set apart in it, and old notes in a fold of their own. */
function drawPieces(li: HTMLElement, lineId: number, pieces: Piece[], by: TrailEntry["by"], reading: Reading, after: string | undefined): void {
  const text = make("p", "trail-text");
  const blocks: HTMLElement[] = [];
  for (const piece of pieces) {
    if (piece.kind === "app") text.append(appWords(piece.text, by, reading, reading.today));
    else if (piece.kind === "title") text.append(make("span", "quoted", piece.text));
    else blocks.push(fold(lineId, piece.text, after));
  }
  li.append(text, ...blocks);
}

function drawLine(line: TrailEntry, now: Date, pieces: Piece[] | null, reading: Reading, after?: string): HTMLLIElement {
  const li = make("li", "trail-line");
  li.dataset.kind = line.kind;
  li.dataset.by = line.by.kind;

  const head = make("div", "trail-by");
  const who = make("span", "trail-who", byName(line.by));
  who.title = byWords(line.by);
  head.append(who);
  const how = howWords(line.by);
  if (how !== "") head.append(make("span", "trail-how", how));
  const when = make("time", "trail-when", pastWords(line.at, now));
  when.dateTime = line.at;
  when.title = fullTime(line.at);
  head.append(when);
  li.append(head);

  if (pieces !== null) {
    drawPieces(li, line.id, pieces, line.by, reading, after);
    return li;
  }
  const { app, own } = splitLine(line);
  if (app !== "") li.append(make("p", "trail-text", appWords(app, line.by, reading, reading.today)));
  if (own !== null) {
    const said = make("blockquote", "trail-said", own);
    const colour = colourOf(line);
    if (colour !== null) said.dataset.colour = colour;
    li.append(said);
  }
  return li;
}

/**
 * What the trail on screen was drawn from. The window draws every part again
 * on each change anywhere; a trail is drawn again only when this differs, so
 * a long one (2,000 lines took about 75 ms) doesn't hold up every other
 * change while its task is open (the long run, Batch 6). Lines are only ever
 * added, so the last one and the count say whether it changed. The title
 * goes into how change lines read, and the day into how times read.
 */
let drawnFor = "";

const dayNow = (now: Date) => `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;

export function renderTrail(shell: Shell): void {
  const root = shell.parts.trail;
  const detail = shell.state.detail;
  if (detail?.task.id !== openedOn) {
    opened.clear();
    openedOn = detail?.task.id ?? null;
  }
  if (!detail) {
    drawnFor = "";
    root.replaceChildren();
    return;
  }
  const now = new Date();
  const key = JSON.stringify([detail.task.id, detail.task.title, detail.trail.length, detail.trail.at(-1)?.id ?? null, dayNow(now)]);
  if (key === drawnFor && root.firstChild !== null) return;
  drawnFor = key;
  // Change lines, newest first: each one's title after it is the task's title
  // now, or the title before the next change (words.ts, changedPieces).
  // So too the notes that replaced each old copy: the notes now, or the copy
  // the next change kept. A fold is named where its copy differs (R-3).
  const pieces = new Map<number, Piece[]>();
  const notesAfter = new Map<number, string>();
  let title: string | null = detail.task.title;
  let notes = detail.task.notes;
  for (const line of detail.trail.toReversed()) {
    if (line.kind !== "changed" || line.by.kind === "app") continue;
    const read = changedPieces(line.text, title);
    pieces.set(line.id, read.pieces);
    title = read.titleBefore;
    const old = read.pieces.find((piece) => piece.kind === "notes");
    if (old !== undefined) {
      notesAfter.set(line.id, notes);
      notes = old.text;
    }
  }
  const reading: Reading = { ref: detail.task.ref, today: dayOfMoment(now.toISOString()) };
  const list = make("ol", "trail");
  for (const line of detail.trail) list.append(drawLine(line, now, pieces.get(line.id) ?? null, reading, notesAfter.get(line.id)));
  root.replaceChildren(make("h2", "trail-heading", "Trail"), list);
}

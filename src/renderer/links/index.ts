// Links in the open task's notes, and the buttons that open what the task is
// about (Batch 9, item 8). The main process finds and judges the links
// (src/links/, src/main/links.ts) and gives them with the task's details;
// this only draws them, in two places:
// - The notes, when they have links: the same box, read, with each link a
//   word that opens it. A click anywhere else on them (or Return) goes to the
//   box to type in, holding the notes exactly as they are kept, caret where
//   the person clicked. A key that types goes there too, caret at the end, and types
//   itself, so no letter acts on the task here (src/renderer/keys/). Leaving
//   the box shows the links again, once what they typed is kept. Notes with no
//   links are the box, as before. Return acts only alone: Command-Return is
//   Mark done, on a link as anywhere.
// - Under the title, above the settings: a button for each link alone
//   on its line, at most three, each with where it goes, whole, beside it,
//   or under every one of them when one doesn't fit beside its button.
// A file named alone on its line that isn't there shows in the notes muted,
// with "not found" beside it, and gets no button: nothing opens it (F-16).
// A link's text is the notes' own characters, which are exactly where it
// goes; its tooltip and its button say where, whole. It is never an <a>
// with an address: the page can't go anywhere, and a click asks the main
// process, which checks it all again. A task waiting for the person's OK has neither:
// its notes are the box, as before.
// Nor has a task a run nobody watched changed, until the person edits it here or
// reopens it (F12, src/links/unwatched.ts). Where the buttons go, one plain
// line says how to get them back, and why when the line above Start doesn't
// say it already (it shows only on a task the person can start).
// Everything here is put in as text (textContent), never as HTML.
import { buttonsFor } from "../../links/find.ts";
import { LINKS_OFF, LINKS_OFF_WHY } from "../../links/unwatched.ts";
import type { Detail, Link, TaskId } from "../../window/contract.ts";
import { make } from "../edit/dom.ts";
import { landOn } from "../keys/land.ts";
import type { Shell } from "../shell/shell.ts";
import { changedLineShows } from "../start/index.ts";

/** A file's name, from its full path. */
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** A page's site, as the person reads it: "example.com" for https://www.example.com/a/b. Null if it can't be read. */
function siteOf(address: string): string | null {
  try {
    return new URL(address).hostname.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/** What a button says it does: which page ("Open example.com", Batch 10, F-30) or which file. Where it goes is shown whole beside or under it. */
export function buttonLabel(link: Link): string {
  if (link.kind === "web") {
    const site = siteOf(link.target);
    return site === null ? "Open the page" : `Open ${site}`;
  }
  return link.app === "Corillo" ? `Open ${nameOf(link.target)} in Corillo` : `Open ${nameOf(link.target)}`;
}

/** Beside a file named in the notes that isn't there (F-16). */
export const GONE_WORDS = "not found";

/** A link's tooltip: where it goes, whole, and what opens it. */
export function linkTip(link: Link): string {
  if (link.kind === "web") return `Opens ${link.shown} in your browser.`;
  return link.app === "Corillo" ? `Opens ${link.shown} in Corillo.` : `Opens ${link.shown}.`;
}

/** The links the task's details may show: none while it waits for the person's OK, or while a run nobody watched has them off. */
const linksOf = (detail: Detail | null, id: TaskId): Link[] =>
  detail && detail.task.id === id && !detail.task.waitingForOk && detail.linksOff !== true ? detail.links : [];

/** The line where the buttons go while a run nobody watched has the links off, or null. */
function offWords(detail: Detail | null, id: TaskId): string | null {
  if (!detail || detail.task.id !== id || detail.linksOff !== true) return null;
  return changedLineShows(detail) ? LINKS_OFF : LINKS_OFF_WHY;
}

/** The last link opened and when, so a double click opens it once. */
let last = { target: "", at: 0 };
const ONCE_MS = 800;

/**
 * Open a link, for the person's click or key press. Called right in the click's
 * handler, so their click is still in effect when the bridge asks (preload.ts).
 * Only the first click of a double click opens: the second may land on a
 * link or button that has just come under the pointer, as when Approve's
 * click shows a task's links and pushes its notes down. And a link or
 * button that comes under the resting pointer can't be clicked there for a
 * moment, as Approve can't (src/renderer/waiting/).
 */
function open(shell: Shell, id: TaskId, link: Link): void {
  const now = performance.now();
  if (last.target === link.target && now - last.at < ONCE_MS) return;
  last = { target: link.target, at: now };
  shell.api.openLink(id, link.target).then(
    (result) => {
      if (!result.ok) shell.say(result.message, "failed");
    },
    () => shell.say("Something went wrong, and nothing was opened.", "failed"),
  );
}

export interface OpenButtons {
  root: HTMLElement;
  /** After every redraw: drawn again only when the links changed. */
  update(): void;
}

/**
 * Where each button goes shows beside it when every one fits beside its
 * button, else under every one: never beside one and under the next (Batch
 * 9, the polish pass). Measured when the buttons are drawn and whenever the
 * pane changes width. The pane is watched, not the buttons: their own height
 * changes when this decides.
 */
function lineUp(root: HTMLElement): void {
  root.classList.remove("under");
  const wraps = [...root.querySelectorAll(".open-link")].some((item) => {
    const button = item.querySelector(".open-button")?.getBoundingClientRect();
    const where = item.querySelector(".open-where")?.getBoundingClientRect();
    return button !== undefined && where !== undefined && where.top >= button.bottom - 1;
  });
  root.classList.toggle("under", wraps);
}

/** The buttons drawn now, and the one watch on the pane's width for them. */
let shown: HTMLElement | null = null;
let watch: ResizeObserver | null = null;
let paneWidth = -1;

function watchPane(shell: Shell): void {
  if (watch) return;
  watch = new ResizeObserver(([entry]) => {
    const width = entry?.contentRect.width ?? -1;
    if (width === paneWidth) return;
    paneWidth = width;
    if (shown?.isConnected) lineUp(shown);
  });
  watch.observe(shell.parts.detail);
}

/** The buttons under the title, for task `id`. */
export function openButtons(shell: Shell, id: TaskId): OpenButtons {
  const root = make("div", "open-links");
  shown = root;
  watchPane(shell);
  let drawn = "";
  return {
    root,
    update() {
      const off = offWords(shell.state.detail, id);
      // A gone file has nothing to open: no button (F-16).
      const buttons = buttonsFor(linksOf(shell.state.detail, id).filter((link) => link.gone !== true));
      const key = JSON.stringify([off, buttons]);
      if (key === drawn) return;
      drawn = key;
      if (off !== null) {
        // A line, not a group of buttons: read as the words it is.
        root.removeAttribute("role");
        root.removeAttribute("aria-label");
        root.classList.remove("under");
        root.replaceChildren(make("p", "open-off", off));
        return;
      }
      root.setAttribute("role", "group");
      root.setAttribute("aria-label", "Open");
      const had = root.contains(document.activeElement) ? ((document.activeElement as HTMLElement).dataset.focusKey ?? null) : null;
      root.replaceChildren(
        ...buttons.map((link) => {
          const item = make("div", "open-link");
          const button = make("button", "open-button", buttonLabel(link));
          button.type = "button";
          button.title = linkTip(link);
          button.dataset.focusKey = link.target;
          button.addEventListener("click", (event) => {
            // The second click of a double click was meant for what was here before (see open).
            if (event.detail <= 1) open(shell, id, link);
          });
          // A key held down presses it once.
          button.addEventListener("keydown", (event) => {
            if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
          });
          item.append(button, make("span", "open-where", link.shown));
          return item;
        }),
      );
      if (root.isConnected) lineUp(root);
      if (had !== null) root.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(had)}"]`)?.focus({ preventScroll: true });
    },
  };
}

export interface LinkedNotes {
  /** After every update of the box: shows the notes with their links, or the box. */
  update(): void;
}

/**
 * The notes of task `id` with their links. `box` is the notes' own box, and
 * `idle` says whether it may be brought up to date (it doesn't have the keys
 * and isn't being saved). The notes are shown read only while the box is
 * idle, so they are always what the box holds and the store keeps.
 */
export function linkedNotes(shell: Shell, id: TaskId, box: HTMLTextAreaElement, label: HTMLElement, idle: () => boolean): LinkedNotes {
  const view = make("div", "edit-notes edit-notes-read");
  view.tabIndex = 0;
  view.title = "Click to edit the notes.";
  // A group can carry a name, and its links keep theirs (a button would
  // flatten them): named for what Return does on it (Batch 11, G-18).
  view.setAttribute("role", "group");
  view.setAttribute("aria-label", "Notes, with links. Press Return to edit them.");
  let drawn = "";

  /** Go to the box to type in, the caret at `at` (the end when not given). */
  const edit = (at?: number) => {
    if (view.isConnected) view.replaceWith(box);
    box.focus({ preventScroll: true });
    const caret = at ?? box.value.length;
    box.setSelectionRange(caret, caret);
  };

  /** Where in the notes a click at (x, y) on the shown notes falls, if it is on their text. */
  const offsetAt = (x: number, y: number): number | undefined => {
    const caret = document.caretPositionFromPoint?.(x, y);
    const node = caret?.offsetNode;
    const piece = node?.parentElement?.closest<HTMLElement>("[data-start]");
    if (!caret || !node || node.nodeType !== Node.TEXT_NODE || !piece || !view.contains(piece)) return undefined;
    return Number(piece.dataset.start) + caret.offset;
  };

  view.addEventListener("click", (event) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest(".note-link")) return;
    // A stretch of the notes selected to copy stays selected.
    if (!(window.getSelection()?.isCollapsed ?? true)) return;
    edit(offsetAt(event.clientX, event.clientY));
  });
  view.addEventListener("keydown", (event) => {
    if (event.isComposing || event.metaKey || event.ctrlKey) return;
    // Return alone goes to the box. With Command it is Mark done, the window's key (src/renderer/keys/).
    if (event.key === "Enter") {
      if (event.target !== view || event.altKey || event.shiftKey) return;
      event.preventDefault();
      edit();
      return;
    }
    // Space never types a space at the end of the notes, which leaving would
    // save as a change with words that look the same. On a link it does
    // nothing (Batch 11, G-1); on the notes it opens their box, as Return
    // does, and held down it types nothing there either (review, R-1).
    if (event.key === " ") {
      event.preventDefault();
      if (event.target !== view || event.repeat) return;
      edit();
      landOn(box);
      return;
    }
    // A key that types, here or on a link, goes to the box, caret at the end,
    // and types itself there, as in the box: the notes look like it, so a
    // letter is never a key that acts on the task (T, W and D defer it).
    if ([...event.key].length === 1) edit();
  });
  // The label names the box: a click on it goes there, as on any field.
  label.addEventListener("click", (event) => {
    if (!view.isConnected) return;
    event.preventDefault();
    edit();
  });

  const draw = (notes: string, links: Link[]) => {
    const key = JSON.stringify([notes, links]);
    if (key === drawn) return;
    drawn = key;
    const pieces: HTMLElement[] = [];
    const text = (from: number, to: number) => {
      if (to <= from) return;
      const piece = make("span", "note-text", notes.slice(from, to));
      piece.dataset.start = String(from);
      pieces.push(piece);
    };
    let at = 0;
    for (const link of links) {
      text(at, link.start);
      if (link.gone === true) {
        // A file that isn't there: muted, with "not found" beside it, and
        // nothing to press (Batch 25, F-16). A click on it goes to the box, as
        // on the words around it; "not found" isn't part of the notes, so it
        // can't be selected with them.
        const gone = make("span", "note-gone", notes.slice(link.start, link.end));
        gone.dataset.start = String(link.start);
        gone.title = `${link.shown} isn't there. It may have been moved or deleted.`;
        const why = make("span", "note-gone-why", GONE_WORDS);
        pieces.push(gone, why);
        at = link.end;
        continue;
      }
      const word = make("span", "note-link", notes.slice(link.start, link.end));
      word.dataset.start = String(link.start);
      word.dataset.target = link.target;
      word.setAttribute("role", "link");
      word.tabIndex = 0;
      word.title = linkTip(link);
      word.addEventListener("click", (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        if (event.detail <= 1) open(shell, id, link);
      });
      word.addEventListener("keydown", (event) => {
        // Return alone: with Command it is Mark done, the window's key.
        if (event.key !== "Enter" || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        if (!event.repeat) open(shell, id, link);
      });
      pieces.push(word);
      at = link.end;
    }
    text(at, notes.length);
    view.replaceChildren(...pieces);
  };

  return {
    update() {
      const detail = shell.state.detail;
      const links = linksOf(detail, id);
      // Read only while the box is idle (not being typed in or saved) and holds just what is kept.
      if (links.length === 0 || !idle() || box.value !== detail!.task.notes) {
        if (view.isConnected) view.replaceWith(box);
        return;
      }
      // A link that had the keys keeps them when the notes are drawn again.
      const had = view.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
      const hadLink = had?.classList.contains("note-link") ? had.dataset.target : undefined;
      draw(detail!.task.notes, links);
      if (box.isConnected) box.replaceWith(view);
      if (hadLink !== undefined && !view.contains(document.activeElement)) {
        [...view.querySelectorAll<HTMLElement>(".note-link")].find((w) => w.dataset.target === hadLink)?.focus({ preventScroll: true });
      }
    },
  };
}

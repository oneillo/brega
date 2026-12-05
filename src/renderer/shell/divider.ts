// The list and the pane on its right (Batch 9, item 1), and the divider
// between them, dragged to resize the columns (first asked for on
// 2026-11-12).
//
// The list keeps its own width. A wider window gives its room to the pane,
// never to the list ("I don't like that some of the content moves to the
// right when I increase the window size"). The pane holds the open task or,
// with none open, one quiet line (shell.ts, NOTHING_OPEN). A window too
// narrow for the list at its width and the pane at MIN_DETAIL shows the list
// alone until a task opens; the two then share the window, and the pane
// keeps MIN_DETAIL.
//
// The divider sets the list's width: drag it, or use the left and right
// arrow keys on it, Home and End for its two ends. A double click puts it
// back. The width is remembered for next time. Where it can't move, it is
// no Tab stop.
//
// Whatever the person chooses, the list keeps room for its tabs and for Mine, Agents
// and All (items 3 and 9): the pane always starts clear of the last tab, and
// nothing in the list's bar is cut off.
//
// What it decides goes on #body, for style.css: --list-width, and data-pane
// ("task" with a task open, "empty" with the pane's quiet line, none for the
// list alone), and data-narrow-list when the list beside an open task is too
// narrow for a notice in two lines (NOTICE_LIST; Batch 13, item 3, and its
// review's R-2: there the notice sits over the details' foot instead of in
// the list's corner).

const KEY = "brega.listWidth";
/** Before Batch 9 the divider kept the details' width, under this name. Read once, then removed. */
const OLD_KEY = "brega.detailWidth";
/** The list's width until the person moves the divider. In the window's first size (900), the details are as wide as before (440). */
export const DEFAULT_LIST = 460;
/**
 * The pane never gets narrower than this. 296, not 300 (Batch 15, item 3):
 * at the smallest window (560) the list beside an open task then gives its
 * rows 207 pixels. Since Batch 26 (A-7) a list under 360 pixels puts each
 * row's day and marks under its title, so every row there has one shape.
 */
export const MIN_DETAIL = 296;
/** The divider stops here, unless the window is too narrow for it and the pane: then the pane keeps MIN_DETAIL. */
export const MIN_LIST = 280;
/**
 * Beside an open task, a list narrower than this can't hold a notice in two
 * lines, so the notice sits over the foot of the details instead (Batch 13,
 * item 3; review R-2). Measured: a tick's notice, naming a task by a whole
 * 40-character title, with its Undo, takes two lines from 327 to 331 pixels
 * of list, as the letters go; 336 leaves a little over. Windows up to 632
 * wide, with the divider where it starts.
 */
export const NOTICE_LIST = 336;
/** Room kept between the last tab and the pane. */
export const TAB_ROOM = 12;
/** How far one arrow key moves it. */
export const STEP = 16;
/** The divider's own width (style.css). */
const LINE = 1;

/** The list's width as VoiceOver reads it: "460 pixels". */
export const widthWords = (width: number) => `${Math.round(width)} pixels`;

export interface Layout {
  /** Fit the list and the pane to the window and to what is drawn now: after every redraw. */
  update(): void;
}

function read(key: string): number | null {
  try {
    const kept = Number(localStorage.getItem(key));
    return Number.isFinite(kept) && kept > 0 ? kept : null;
  } catch {
    return null; // No storage: the default width.
  }
}

function remember(width: number | null): void {
  try {
    if (width === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, String(Math.round(width)));
  } catch {
    // No storage: it starts at the default width next time.
  }
}

const part = (id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`The page has no #${id}.`);
  return el;
};

export function installDivider(): Layout {
  const body = part("body");
  const divider = part("divider");
  const view = part("view");
  const tabs = part("tabs");
  const detail = part("detail");

  const room = () => body.clientWidth - LINE;
  /** What the divider's tooltip says while it can move (index.html). */
  const MOVES = divider.title;

  // The details' width the person chose before Batch 9 becomes the list's width that leaves them as wide in this window.
  let wanted = read(KEY);
  if (wanted === null) {
    const old = read(OLD_KEY);
    if (old !== null) {
      wanted = Math.max(MIN_LIST, room() - old);
      remember(wanted);
    }
    try {
      localStorage.removeItem(OLD_KEY);
    } catch {
      // No storage: nothing was kept.
    }
  }
  wanted ??= DEFAULT_LIST;

  /** The widest the Tasks tab's switch has needed in this window, so its width doesn't change between tabs. */
  let switchNeed = 0;
  /** The least the list may have: room for the tabs, and for Mine, Agents and All with their counts. */
  const floor = () => {
    const tabsNeed = tabs.getBoundingClientRect().right - body.getBoundingClientRect().left + TAB_ROOM;
    const whose = view.querySelector<HTMLElement>(".whose-switch");
    const bar = whose?.parentElement;
    if (whose && bar) {
      const style = getComputedStyle(bar);
      const gutter = view.offsetWidth - view.clientWidth;
      switchNeed = Math.max(switchNeed, whose.offsetWidth + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + gutter);
    }
    return Math.ceil(Math.max(tabsNeed, switchNeed));
  };

  /** The list's width beside the pane: what the person chose, inside this window's limits. */
  const fit = () => {
    const most = room() - MIN_DETAIL;
    return Math.max(Math.min(Math.max(wanted!, MIN_LIST), most), floor());
  };

  const apply = () => {
    const width = fit();
    const open = !detail.hidden;
    // With no task open, the pane shows only when the list has its whole width beside it.
    const roomy = room() - Math.max(wanted!, MIN_LIST, floor()) >= MIN_DETAIL;
    if (open) body.dataset.pane = "task";
    else if (roomy) body.dataset.pane = "empty";
    else delete body.dataset.pane;
    body.style.setProperty("--list-width", `${width}px`);
    body.toggleAttribute("data-narrow-list", open && width < NOTICE_LIST);
    // For VoiceOver: the width, between the least and the most it can be in
    // this window (Batch 11, G-15). With no most, Chromium takes 100.
    divider.setAttribute("aria-valuenow", String(Math.round(width)));
    // And in words, which VoiceOver reads as it moves (Batch 25, F-19).
    divider.setAttribute("aria-valuetext", widthWords(width));
    divider.setAttribute("aria-valuemin", String(Math.round(Math.min(width, Math.max(MIN_LIST, floor())))));
    divider.setAttribute("aria-valuemax", String(Math.round(Math.max(width, room() - MIN_DETAIL))));
    // No room to move it either way (Batch 10, F-27): it says so by not looking as if it can (style.css).
    const fixed = room() - MIN_DETAIL <= Math.max(MIN_LIST, floor());
    divider.toggleAttribute("data-fixed", fixed);
    divider.title = fixed ? "" : MOVES;
    // Nothing for the keys to do there: not a Tab stop (Batch 25, F-19).
    divider.tabIndex = fixed ? -1 : 0;
  };
  const choose = (width: number) => {
    wanted = width;
    wanted = fit();
    remember(wanted);
    apply();
  };

  apply();
  window.addEventListener("resize", apply);

  divider.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    divider.setPointerCapture(event.pointerId);
    divider.classList.add("dragging");
    const left = body.getBoundingClientRect().left;
    const move = (e: PointerEvent) => choose(e.clientX - left - LINE / 2);
    const done = () => {
      divider.classList.remove("dragging");
      divider.removeEventListener("pointermove", move);
      divider.removeEventListener("pointerup", done);
      divider.removeEventListener("pointercancel", done);
    };
    divider.addEventListener("pointermove", move);
    divider.addEventListener("pointerup", done);
    divider.addEventListener("pointercancel", done);
  });

  divider.addEventListener("keydown", (event) => {
    // The divider goes the way of the arrow: left makes the list narrower and the details wider.
    if (event.key === "ArrowLeft") choose(fit() - STEP);
    else if (event.key === "ArrowRight") choose(fit() + STEP);
    // Home and End: to its two ends, the narrowest list and the widest (Batch 25, F-19).
    else if (event.key === "Home") choose(0);
    else if (event.key === "End") choose(Number.MAX_SAFE_INTEGER);
    else return;
    event.preventDefault();
  });

  divider.addEventListener("dblclick", () => {
    wanted = DEFAULT_LIST;
    remember(null);
    apply();
  });

  return { update: apply };
}

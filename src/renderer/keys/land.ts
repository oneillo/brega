// Where the keys land after something the person did takes away what had them
// (Batch 11, G-2 and G-4): a button that is gone once pressed (Start,
// Approve, Clear all, the x that clears a day), a box left with Escape, a
// list shown with nothing holding the keys. The window's parts call landOn
// with what took its place, so the keys are always somewhere the person can see.
//
// A key held down repeats. Once the keys land on a button or a list to pick
// from, a held Return or Space would press it too: Return on the open row
// would start an agent, Return on Start would then show Rex. So the key
// that was down when the keys landed acts no more until it is let go.
//
// A second quick press is like a double click (Batch 40, B40-1): when the
// keys land somewhere because the button pressed went away (Approve, Looks
// good, Reopen, a Review row's own buttons), the caller asks them to settle
// there, and Return and Space do nothing on it for a moment. Only on that
// one place: once the arrows or Tab move the keys on, they act at once. The
// place is the control, not the element: when the list is drawn again inside
// the pause (the watch redraws after every change), the new element with the
// same focus key keeps it (Batch 40 review, B40R-1). A second press held
// down inside the pause acts no more until it is let go (B40R-3).
//
// No imports from the window's other parts: they all use this one.

/** Return and Space, as the page names them: the keys that press what has the keys. */
const PRESSING = new Set(["Enter", " "]);

/** The keys down now. */
const down = new Set<string>();
/** Keys held since the keys landed: their repeats are dropped until they are let go. */
const held = new Set<string>();
/** Where the keys landed to settle (the element, and its focus key if it has one), and until when Return and Space do nothing there. */
let settling: { el: HTMLElement; key: string | null; until: number } | null = null;
/** Keys pressed while settling: their key up does nothing either (Space presses a button on key up). */
const dropped = new Set<string>();
/** What the person used last: the pointer (a click, a tap) or the keys. */
let last: "pointer" | "keys" = "keys";

let installed = false;

/** Whether `el` is where the keys settled: the same element, or one drawn in its place with the same focus key. */
function settledOn(el: EventTarget | null): boolean {
  if (settling === null) return false;
  if (el === settling.el) return true;
  return settling.key !== null && el instanceof HTMLElement && el.dataset.focusKey === settling.key;
}

function install(): void {
  if (installed) return;
  installed = true;
  window.addEventListener(
    "keydown",
    (event) => {
      last = "keys";
      if (held.has(event.key) && event.repeat) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (PRESSING.has(event.key) && settling !== null && settledOn(document.activeElement) && performance.now() < settling.until) {
        event.preventDefault();
        event.stopImmediatePropagation();
        dropped.add(event.key);
        held.add(event.key);
        return;
      }
      down.add(event.key);
    },
    { capture: true },
  );
  window.addEventListener(
    "keyup",
    (event) => {
      // A Mac sends no key up for a key let go while Command is held: with Command up, none is down.
      if (event.key === "Meta") {
        down.clear();
        dropped.clear();
      }
      down.delete(event.key);
      if (held.delete(event.key) && event.key === " ") event.preventDefault();
      if (dropped.delete(event.key)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    { capture: true },
  );
  // The keys moved on (an arrow, Tab, a click): where they go acts at once.
  window.addEventListener(
    "focusin",
    (event) => {
      if (settling !== null && !settledOn(event.target)) settling = null;
    },
    { capture: true },
  );
  window.addEventListener("pointerdown", () => (last = "pointer"), { capture: true });
  // Let go anywhere else (another app in front): nothing is held here any more.
  window.addEventListener("blur", () => {
    down.clear();
    held.clear();
    dropped.clear();
  });
}

/** What the person used last, the pointer or the keys. */
export const lastInput = (): "pointer" | "keys" => last;

/** Whether nothing in the window has the keys. */
export const keysNowhere = (): boolean => document.activeElement === null || document.activeElement === document.body;

/**
 * Put the keys on `el`. A Return or Space held down as they land doesn't
 * press it. Scrolled into view only if it is out of sight. With `settle`
 * (in milliseconds), Return and Space do nothing there for that long: the
 * keys landed because the button pressed went away, so a quick second
 * press acts on nothing. `scroll: false` keeps the view where it is.
 */
export function landOn(el: HTMLElement | null | undefined, how: { settle?: number; scroll?: false } = {}): boolean {
  install();
  if (!el || !el.isConnected) return false;
  for (const key of down) if (PRESSING.has(key)) held.add(key);
  el.focus(how.scroll === false ? { preventScroll: true } : undefined);
  const landed = document.activeElement === el;
  if (landed && how.settle !== undefined) settling = { el, key: el.dataset.focusKey ?? null, until: performance.now() + how.settle };
  return landed;
}

/** Start listening for held keys, before the first key lands anything. */
export function installLanding(): void {
  install();
}

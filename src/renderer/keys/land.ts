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
// No imports from the window's other parts: they all use this one.

/** Return and Space, as the page names them: the keys that press what has the keys. */
const PRESSING = new Set(["Enter", " "]);

/** The keys down now. */
const down = new Set<string>();
/** Keys held since the keys landed: their repeats are dropped until they are let go. */
const held = new Set<string>();
/** What the person used last: the pointer (a click, a tap) or the keys. */
let last: "pointer" | "keys" = "keys";

let installed = false;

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
      down.add(event.key);
    },
    { capture: true },
  );
  window.addEventListener(
    "keyup",
    (event) => {
      // A Mac sends no key up for a key let go while Command is held: with Command up, none is down.
      if (event.key === "Meta") down.clear();
      down.delete(event.key);
      if (held.delete(event.key) && event.key === " ") event.preventDefault();
    },
    { capture: true },
  );
  window.addEventListener("pointerdown", () => (last = "pointer"), { capture: true });
  // Let go anywhere else (another app in front): nothing is held here any more.
  window.addEventListener("blur", () => {
    down.clear();
    held.clear();
  });
}

/** What the person used last, the pointer or the keys. */
export const lastInput = (): "pointer" | "keys" => last;

/** Whether nothing in the window has the keys. */
export const keysNowhere = (): boolean => document.activeElement === null || document.activeElement === document.body;

/**
 * Put the keys on `el`. A Return or Space held down as they land doesn't
 * press it. Scrolled into view only if it is out of sight.
 */
export function landOn(el: HTMLElement | null | undefined): boolean {
  install();
  if (!el || !el.isConnected) return false;
  for (const key of down) if (PRESSING.has(key)) held.add(key);
  el.focus();
  return document.activeElement === el;
}

/** Start listening for held keys, before the first key lands anything. */
export function installLanding(): void {
  install();
}

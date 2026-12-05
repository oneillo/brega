// Every key the window has (Batch 9, item 11), in one table: the menu shows
// each one (src/main/menu.ts), the window acts on it (index.ts), and Help
// lists them all (src/renderer/help/page.ts). Fixed words only: this file is
// in the main process's bundle, the window's and Help's.
//
// A Mac menu here only ever holds a key with Command. A key without it in the
// menu would be taken by the menu before the page sees it, so it couldn't be
// typed in a box (Chromium's own code says a menu must hold none). So the
// keys without Command (the arrows, Return, Space, Escape, T, W and D) are
// the window's alone, and each has a twin with Command that the menu shows.
//
// Keys that change a task or move in the list never act while a box has the
// keys (the add box, search, the title, the notes, a day, any field): Escape
// leaves the box first. Keys that change what the list shows work from a box
// too, as Command-F does, and leave the box first, as a click would, so
// what was typed is kept.
import type { KeyCommand } from "../../window/contract.ts";

export interface Key {
  /** The menu item's id, and the command the menu sends when the person picks it. */
  command: KeyCommand;
  /** The menu item's words. */
  label: string;
  /** The key with Command, as Electron writes it ("CmdOrCtrl+1"). */
  accelerator: string;
  /** The same thing without Command, in the window only: Help lists it, and a single letter here acts on its own. */
  plain?: string;
  /** True when it works while a box has the keys (it changes what the list shows). */
  fromBox: boolean;
}

/** View: the tabs, in the order they stand (Decisions between Review and Done, Batch 36), the switch and Show deferred. */
export const VIEW_KEYS: readonly Key[] = [
  { command: "show-tasks", label: "Tasks", accelerator: "CmdOrCtrl+1", fromBox: true },
  { command: "show-review", label: "Review", accelerator: "CmdOrCtrl+2", fromBox: true },
  { command: "show-decisions", label: "Decisions", accelerator: "CmdOrCtrl+3", fromBox: true },
  { command: "show-done", label: "Done", accelerator: "CmdOrCtrl+4", fromBox: true },
  { command: "show-mine", label: "Mine", accelerator: "Alt+CmdOrCtrl+1", fromBox: true },
  { command: "show-agents", label: "Agents", accelerator: "Alt+CmdOrCtrl+2", fromBox: true },
  { command: "show-all", label: "All", accelerator: "Alt+CmdOrCtrl+3", fromBox: true },
  { command: "show-deferred", label: "Show Deferred", accelerator: "Alt+CmdOrCtrl+4", fromBox: true },
];

/**
 * Task: moving in the list, opening and closing a task, and what can be done
 * to it, in the order of the open task's row of actions (Start, Mark done,
 * Drop; in Review, Looks good and Reopen). Groups are split by a line in the menu.
 */
export const TASK_KEYS: readonly (readonly Key[])[] = [
  [
    { command: "open-task", label: "Open Task", accelerator: "CmdOrCtrl+Down", plain: "Return", fromBox: false },
    { command: "close-task", label: "Close Task", accelerator: "CmdOrCtrl+Up", plain: "Escape", fromBox: false },
    { command: "next-task", label: "Next Task", accelerator: "Alt+CmdOrCtrl+Down", plain: "Down Arrow", fromBox: false },
    { command: "previous-task", label: "Previous Task", accelerator: "Alt+CmdOrCtrl+Up", plain: "Up Arrow", fromBox: false },
  ],
  [
    { command: "start", label: "Start with Agent", accelerator: "CmdOrCtrl+R", fromBox: false },
    { command: "mark-done", label: "Mark Done", accelerator: "CmdOrCtrl+Return", fromBox: false },
    { command: "drop", label: "Drop", accelerator: "CmdOrCtrl+Backspace", fromBox: false },
  ],
  // A task an agent finished, in Review (Batch 26, A-5): its own Looks good
  // and Reopen, pressed. No key for Dismiss or Approve: those act on a task
  // waiting for the person's OK, which no key changes (security review, W-1).
  [
    { command: "looks-good", label: "Looks Good", accelerator: "Shift+CmdOrCtrl+L", fromBox: false },
    { command: "reopen", label: "Reopen", accelerator: "Shift+CmdOrCtrl+O", fromBox: false },
  ],
  [
    { command: "defer-tomorrow", label: "Defer Until Tomorrow", accelerator: "Shift+CmdOrCtrl+T", plain: "T", fromBox: false },
    { command: "defer-week", label: "Defer Until Next Week", accelerator: "Shift+CmdOrCtrl+W", plain: "W", fromBox: false },
    { command: "defer-day", label: "Defer Until…", accelerator: "Shift+CmdOrCtrl+D", plain: "D", fromBox: false },
  ],
];

export const ALL_KEYS: readonly Key[] = [...VIEW_KEYS, ...TASK_KEYS.flat()];

/**
 * The keys that open quick add from any app (spec T10): Control-Option-Space.
 * The one place they are set: macOS is asked for them (src/main/shortcut.ts),
 * and the window names them on its first run (src/renderer/lists/), when
 * another app has them (src/renderer/edit/) and in Help.
 */
export const QUICK_ADD_KEYS = "Control+Alt+Space";

/** A key as the page sees it. */
export interface Chord {
  meta: boolean;
  alt: boolean;
  shift: boolean;
  ctrl: boolean;
  /** A digit, a lower-case letter, or a KeyboardEvent key name ("ArrowDown", "Enter", "Backspace"). */
  key: string;
}

const NAMED: Record<string, string> = { Up: "ArrowUp", Down: "ArrowDown", Return: "Enter", Enter: "Enter", Backspace: "Backspace", Space: " " };

/** An accelerator as the page matches it. On a Mac, CmdOrCtrl is Command. */
export function chordOf(accelerator: string): Chord {
  const chord: Chord = { meta: false, alt: false, shift: false, ctrl: false, key: "" };
  for (const part of accelerator.split("+")) {
    if (part === "CmdOrCtrl" || part === "CommandOrControl" || part === "Command" || part === "Cmd") chord.meta = true;
    else if (part === "Alt" || part === "Option") chord.alt = true;
    else if (part === "Shift") chord.shift = true;
    else if (part === "Ctrl" || part === "Control") chord.ctrl = true;
    else chord.key = NAMED[part] ?? part.toLowerCase();
  }
  return chord;
}

/** Whether a key press is this chord. Digits go by the key's place (Option turns 1 into another sign), letters by what they type. */
export function pressed(chord: Chord, event: Pick<KeyboardEvent, "metaKey" | "altKey" | "shiftKey" | "ctrlKey" | "key" | "code">): boolean {
  if (event.metaKey !== chord.meta || event.altKey !== chord.alt || event.shiftKey !== chord.shift || event.ctrlKey !== chord.ctrl) return false;
  if (/^[0-9]$/.test(chord.key)) return event.code === `Digit${chord.key}`;
  if (/^[a-z]$/.test(chord.key)) return event.key.toLowerCase() === chord.key || (chord.alt && event.code === `Key${chord.key.toUpperCase()}`);
  return event.key === chord.key;
}

const WORDS: Record<string, string> = { ArrowUp: "Up Arrow", ArrowDown: "Down Arrow", Enter: "Return", Backspace: "Delete", " ": "Space" };

/** A key in words, the way Mac help writes it: "Option-Command-1", "Command-Down Arrow". */
export function keyWords(accelerator: string): string {
  const c = chordOf(accelerator);
  const names = [c.ctrl && "Control", c.alt && "Option", c.shift && "Shift", c.meta && "Command"].filter(Boolean);
  return [...names, WORDS[c.key] ?? c.key.toUpperCase()].join("-");
}

// The keyboard shortcut that opens quick add from any app (spec T10,
// Control-Option-Space): it brings the window up with the quick-add box
// ready. If macOS won't give the app the keys (another app has them), the
// window says so once.
//
// When the app runs hidden (tests, trial runs) the keys are never taken from
// macOS: a test would take them from your own copy of the app. A
// stand-in takes their place, which a test presses with
// app.emit(PRESS_EVENT), and which refuses them when KEYS_TAKEN_ENV is "1".
import { app, BrowserWindow, globalShortcut, type WebContents } from "electron";
import { QUICK_ADD_KEYS } from "../renderer/keys/table.ts";
import type { WindowCommand } from "../window/contract.ts";

/** Hidden runs only: the app event that stands for pressing the keys. */
export const PRESS_EVENT = "tasks-test:press-quick-add-keys";
/** Hidden runs only: "1" makes the stand-in refuse the keys, as if another app had them. */
export const KEYS_TAKEN_ENV = "TASKS_TEST_KEYS_TAKEN";

export interface ShortcutOptions {
  hidden: boolean;
  /** The window, made if it was closed, and shown unless the app runs hidden. */
  showWindow: () => BrowserWindow;
  /** Ask the window to do something. */
  send: (command: WindowCommand) => void;
}

/** What gives the app keys that work from any app: macOS, or the stand-in. */
interface Keys {
  register(accelerator: string, press: () => void): boolean;
  unregister(accelerator: string): void;
}

let current: ShortcutOptions | null = null;
/** Pages that have finished loading, so a command sent to them is heard. */
const loaded = new WeakSet<WebContents>();

function whenLoaded(contents: WebContents, fn: () => void): void {
  if (loaded.has(contents) && !contents.isLoading()) fn();
  else contents.once("did-finish-load", fn);
}

/**
 * Bring the window up (made again if it was closed) and, once its page is
 * ready, ask it to do `command`. The menu's New Task uses this too.
 */
export function showFor(command: WindowCommand, send: (command: WindowCommand) => void): void {
  if (!current) return send(command);
  const w = current.showWindow();
  if (!current.hidden) {
    if (w.isMinimized()) w.restore();
    w.focus();
  }
  whenLoaded(w.webContents, () => send(command));
}

function standIn(): Keys {
  // The app is an event emitter; its typings know only Electron's own events.
  const events = app as unknown as NodeJS.EventEmitter;
  let pressed: (() => void) | null = null;
  return {
    register(_accelerator, press) {
      if (process.env[KEYS_TAKEN_ENV] === "1") return false;
      pressed = press;
      events.on(PRESS_EVENT, press);
      return true;
    },
    unregister() {
      if (pressed) events.off(PRESS_EVENT, pressed);
      pressed = null;
    },
  };
}

/** Register the shortcut. Returns a function that removes it. */
export function installShortcut(options: ShortcutOptions): () => void {
  current = options;
  app.on("web-contents-created", (_event, contents) => contents.on("did-finish-load", () => loaded.add(contents)));
  const keys: Keys = options.hidden ? standIn() : globalShortcut;

  const press = () => {
    // The person pressed the keys in another app: this one comes to the front.
    if (!options.hidden) app.focus({ steal: true });
    showFor("quick-add", options.send);
  };
  if (keys.register(QUICK_ADD_KEYS, press)) return () => keys.unregister(QUICK_ADD_KEYS);

  // Said once, in the first window, when its page is ready.
  const tell = () => options.send("keys-taken");
  const [open] = BrowserWindow.getAllWindows();
  if (open) whenLoaded(open.webContents, tell);
  else app.once("browser-window-created", (_event, w) => w.webContents.once("did-finish-load", tell));
  return () => undefined;
}

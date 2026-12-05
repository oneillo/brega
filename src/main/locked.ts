// What every window of the app runs with, so Help's window (help.ts) is as
// locked down as the main one (main.ts) by the same code. The page is kept
// apart and boxed in, with no Node, and the window only ever shows the page
// it was given: it can't be taken elsewhere and opens no other window. Every
// permission is refused for all of them in main.ts (security review, W-8),
// and each page has its own content security policy.
import type { BrowserWindow, WebPreferences } from "electron";

/** The web settings every window starts with. A window adds its own bridge (preload), if it has one. */
export const LOCKED: WebPreferences = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
};

/** Keep the window on its own page: no navigation, no new windows. */
export function keepOnItsPage(w: BrowserWindow): void {
  w.webContents.on("will-navigate", (e) => e.preventDefault());
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
}

/**
 * Command-W closes the window, as the keys reach it, before the page or the
 * menu see them: File > Close Window never also closes the window behind it.
 * For the windows of their own (Help, Settings); the main window leaves its
 * keys to its page.
 */
export function closeOnCommandW(w: BrowserWindow): void {
  w.webContents.on("before-input-event", (e, input) => {
    if (input.type === "keyDown" && input.meta && !input.alt && !input.control && !input.shift && input.key.toLowerCase() === "w") {
      e.preventDefault();
      // Once the keys are dealt with: Electron still holds the page while it hands them out.
      setImmediate(() => w.isDestroyed() || w.close());
    }
  });
}

/**
 * Escape closes the window, as a Mac's settings window does (Batch 25, F-27,
 * a change to how the person works). For Settings only: Help keeps its own
 * keys. A key held down closes it once.
 */
export function closeOnEscape(w: BrowserWindow): void {
  w.webContents.on("before-input-event", (e, input) => {
    if (input.type === "keyDown" && input.key === "Escape" && !input.meta && !input.alt && !input.control && !input.shift && !input.isAutoRepeat) {
      e.preventDefault();
      setImmediate(() => w.isDestroyed() || w.close());
    }
  });
}

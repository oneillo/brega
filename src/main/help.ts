// Help in a window of its own (Batch 9, item 12), as Corillo's is: from the
// Help menu, whether or not the main window is open. The person's tasks stay as they
// were behind it, and nothing of the main window (tabs, Add a task, Search)
// is in it. Asked for again, the one window comes forward. Command-W closes
// it, and nothing reopens it at the next launch. It follows View >
// Appearance (appearance.ts).
//
// Its page (src/renderer/help/help.html, filled in by scripts/build.mjs from
// page.ts) is fixed words and a stylesheet: no script, no bridge, and the
// main page's content security policy with no script allowed at all. The
// window is locked down as the main one is (locked.ts).
//
// In a hidden run (tests, trial runs) it is made but never shown, so it
// never takes the Mac's focus.
import { BrowserWindow } from "electron";
import { join } from "node:path";
import { HELP_TITLE } from "../renderer/help/page.ts";
import { pageColour } from "./appearance.ts";
import { LOCKED, closeOnCommandW, keepOnItsPage } from "./locked.ts";
import { isHidden } from "./quiet.ts";

/** Help's page, next to the main one in dist/. */
export const HELP_PAGE = join(__dirname, "help.html");

let help: BrowserWindow | null = null;

/** Is this the Help window? (The menu leaves it alone for the main window's commands.) */
export const isHelpWindow = (w: unknown) => help !== null && w === help && !help.isDestroyed();

/** Open Help, or bring the open one forward. */
export function openHelp(): BrowserWindow {
  const hidden = isHidden();
  if (help && !help.isDestroyed()) {
    if (!hidden) {
      if (help.isMinimized()) help.restore();
      help.show();
      help.focus();
    }
    return help;
  }
  // A column of reading, 600 pixels and its margins, as the page was in the main window.
  const w = new BrowserWindow({
    width: 720,
    height: 680,
    minWidth: 420,
    minHeight: 320,
    title: HELP_TITLE,
    show: false,
    backgroundColor: pageColour(),
    // No preload: the page has nothing to ask the app for.
    webPreferences: { ...LOCKED },
  });
  help = w;
  keepOnItsPage(w);
  closeOnCommandW(w);
  w.once("ready-to-show", () => {
    if (!hidden) w.show();
  });
  w.on("closed", () => {
    if (help === w) help = null;
  });
  void w.loadFile(HELP_PAGE);
  return w;
}

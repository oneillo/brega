// View > Appearance (Batch 9, item 2): Match the Mac, Light or Dark, one of
// them ticked, so light or dark can be chosen by hand. The same three names
// as Corillo's (by the same author, MIT).
//
// Electron's nativeTheme carries the choice to everything Brega draws: every
// page's light or dark colours (style.css follows prefers-color-scheme), so
// the window, a task's details and Help; and the Mac's own parts, the title
// bars, the menus and About. Setup draws nothing: it is a command in Terminal.
//
// The choice is kept in view.json, in Electron's own folder inside the data
// folder (main.ts sets it), so a test's throwaway folder holds its own and
// never reads or writes the person's. It is put in place before the first window
// opens, and each window is made in its colour, so nothing flashes the other.
import { app, BrowserWindow, nativeTheme, type MenuItemConstructorOptions } from "electron";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type Appearance = "system" | "light" | "dark";

export const APPEARANCES: { value: Appearance; label: string }[] = [
  { value: "system", label: "Match the Mac" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/** The page's own colour (style.css, --page), light and dark: every window's colour behind its page. */
export const PAGE_COLOUR = { light: "#FFFFFF", dark: "#262D31" } as const;

/** The colour behind the page for the appearance in use now. */
export const pageColour = () => (nativeTheme.shouldUseDarkColors ? PAGE_COLOUR.dark : PAGE_COLOUR.light);

/** Where the choice is kept. Read when asked: main.ts sets Electron's folder first. */
export const viewFile = () => join(app.getPath("userData"), "view.json");

function readView(): Record<string, unknown> {
  try {
    const data: unknown = JSON.parse(readFileSync(viewFile(), "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The kept choice. Anything else in the file (or no file) is Match the Mac. */
export function keptAppearance(): Appearance {
  const kept = readView().appearance;
  return kept === "light" || kept === "dark" ? kept : "system";
}

/** Each window's colour behind its page, to the appearance in use now. */
function recolour(): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.setBackgroundColor(pageColour());
}

function choose(next: Appearance): void {
  nativeTheme.themeSource = next;
  // At once, not only when the Mac says the theme was updated, which can come later.
  recolour();
  try {
    mkdirSync(dirname(viewFile()), { recursive: true });
    writeFileSync(viewFile(), JSON.stringify({ ...readView(), appearance: next }, null, 2) + "\n");
  } catch (e) {
    // Keeping it is a convenience: the choice still applies until Brega quits.
    console.error("The appearance couldn't be kept.", e);
  }
}

/** Put the kept choice in place. Call it before the first window, so that window opens in it. */
export function applyAppearance(): void {
  nativeTheme.themeSource = keptAppearance();
  // A new choice, or the Mac's own change while it is matched: each window's
  // colour behind its page follows, so a resize never shows a strip of the other.
  nativeTheme.on("updated", recolour);
}

/** View > Appearance, with the choice in use ticked. */
export function appearanceMenu(): MenuItemConstructorOptions {
  const now = nativeTheme.themeSource;
  return {
    id: "appearance",
    label: "Appearance",
    submenu: APPEARANCES.map(({ value, label }) => ({
      id: `appearance-${value}`,
      label,
      type: "radio" as const,
      checked: now === value,
      click: () => choose(value),
    })),
  };
}

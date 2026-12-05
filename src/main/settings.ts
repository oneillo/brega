// Settings in a small window of its own (Batch 19, item 2), from Brega >
// Settings… (Command-comma), as a Mac app's settings are. Where sessions
// work, and Choose; then the two Reminders lists (Batch 33, item 2;
// reminder-lists.ts). Asked for again, the one window comes forward.
// The hand-offs row and its switch (Batch 38; scheduler-switch.ts) sit
// between them. Command-W and Escape close it (Escape since Batch 25, F-27). It follows View > Appearance (appearance.ts). It is
// as tall as its words, a refusal included (Batch 25, F-27).
//
// Its own window rather than a sheet in the main one: the main page, which
// shows words agents wrote, gets no new call, and this page shows none of
// them. Its bridge (src/preload/settings.ts) has the folder's two calls,
// which take nothing, and the lists' two, whose row and pick are checked
// here; its page runs only its own script, named by its hash (build.mjs).
// The window is locked down as the main one is (locked.ts).
//
// Choose opens the Mac's own folder picker from here, as a sheet on this
// window. In a hidden run (tests, trial runs) the window is made but never
// shown, and the picker is quiet.ts's stand-in, which cancels, unless a test
// puts its own in: no real picker ever shows. Reminders is reached only
// through the bridge (src/reminders/bridge.ts), which tests point at a
// stand-in: opening Settings never asks macOS for access.
import { BrowserWindow, dialog, ipcMain, type OpenDialogOptions } from "electron";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { openBridge } from "../reminders/bridge.ts";
import { dataFolder } from "../store/index.ts";
import { SETTINGS_CHANNELS, SETTINGS_TITLE, WORK_FOLDER_WORDS } from "../window/settings.ts";
import { pageColour } from "./appearance.ts";
import { LOCKED, closeOnCommandW, closeOnEscape, keepOnItsPage } from "./locked.ts";
import { isHidden } from "./quiet.ts";
import { reminderAnswers } from "./reminder-lists.ts";
import { schedulerAnswers } from "./scheduler-switch.ts";
import { settingsAnswers, type Caller } from "./work-folder.ts";

/** Settings' page, next to the main one in dist/. */
export const SETTINGS_PAGE = join(__dirname, "settings.html");
const SETTINGS_URL = pathToFileURL(SETTINGS_PAGE).href;

let settings: BrowserWindow | null = null;

/** The window's width, and its height before the page says how tall its words are. */
const SETTINGS_WIDTH = 480;
const SETTINGS_HEIGHT = 116;

/**
 * Size Settings to its words (Batch 25, F-27): as tall as its page, a
 * refusal's lines included, and no taller. Asked once the page has drawn
 * what it was just told: the page only changes height when one of its calls
 * is answered, so each answer is followed by this. The page is asked from here,
 * and gets no new call of its own.
 */
async function fitToWords(): Promise<void> {
  const w = settings;
  if (!w || w.isDestroyed()) return;
  try {
    const height: unknown = await w.webContents.executeJavaScript(
      "new Promise((done) => setTimeout(() => done(Math.ceil(document.documentElement.getBoundingClientRect().height))))",
    );
    if (typeof height === "number" && height > 0 && !w.isDestroyed() && w.getContentSize()[1] !== height) w.setContentSize(SETTINGS_WIDTH, height);
  } catch {
    // Closed meanwhile.
  }
}

/** Once an answer has gone to the page, and the page has drawn it: the window fitted to its words. */
const thenFit = <T>(answer: T): T => {
  setImmediate(() => void fitToWords());
  return answer;
};

/** Is this the Settings window? (The menu leaves it alone for the main window's commands.) */
export const isSettingsWindow = (w: unknown) => settings !== null && w === settings && !settings.isDestroyed();

/** The Mac's folder picker, on the Settings window: the folder picked, or null. */
async function pickFolder(start: string): Promise<string | null> {
  const options: OpenDialogOptions = {
    title: WORK_FOLDER_WORDS.label,
    message: WORK_FOLDER_WORDS.pickerMessage,
    buttonLabel: WORK_FOLDER_WORDS.pickerButton,
    defaultPath: start,
    properties: ["openDirectory", "createDirectory"],
  };
  const parent = settings && !settings.isDestroyed() ? settings : null;
  const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
  return picked.canceled ? null : (picked.filePaths[0] ?? null);
}

/** Answer the Settings page: only that page, and nothing it sends is read. */
export function answerSettings(): void {
  const answers = settingsAnswers(
    (caller: Caller) => caller.senderFrame?.url === SETTINGS_URL,
    () => ({ data: dataFolder(), home: homedir() }),
    pickFolder,
  );
  // Each answer is given only the call's sender, never what came with it.
  ipcMain.handle(SETTINGS_CHANNELS.workFolder, (event) => thenFit(answers.workFolder(event)));
  ipcMain.handle(SETTINGS_CHANNELS.chooseWorkFolder, async (event) => thenFit(await answers.chooseWorkFolder(event)));
  const lists = reminderAnswers(
    (caller: Caller) => caller.senderFrame?.url === SETTINGS_URL,
    () => dataFolder(),
    () => openBridge(dataFolder()),
  );
  // The row and the pick, checked there; nothing else sent is read.
  ipcMain.handle(SETTINGS_CHANNELS.reminders, async (event) => thenFit(await lists.reminders(event)));
  ipcMain.handle(SETTINGS_CHANNELS.chooseList, async (event, role: unknown, choice: unknown) => thenFit(await lists.chooseList(event, role, choice)));
  // The hand-offs row (Batch 38): only on or off is read from the page.
  const scheduler = schedulerAnswers(
    (caller: Caller) => caller.senderFrame?.url === SETTINGS_URL,
    () => process.env,
    () => {
      try {
        return dataFolder();
      } catch {
        return null;
      }
    },
  );
  ipcMain.handle(SETTINGS_CHANNELS.scheduler, (event) => thenFit(scheduler.scheduler(event)));
  ipcMain.handle(SETTINGS_CHANNELS.switchScheduler, (event, on: unknown) => thenFit(scheduler.switchScheduler(event, on)));
}

/** Open Settings, or bring the open one forward. */
export function openSettings(): BrowserWindow {
  const hidden = isHidden();
  if (settings && !settings.isDestroyed()) {
    if (!hidden) {
      if (settings.isMinimized()) settings.restore();
      settings.show();
      settings.focus();
    }
    return settings;
  }
  const w = new BrowserWindow({
    width: SETTINGS_WIDTH,
    height: SETTINGS_HEIGHT,
    useContentSize: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: SETTINGS_TITLE,
    show: false,
    backgroundColor: pageColour(),
    webPreferences: { ...LOCKED, preload: join(__dirname, "settings-preload.cjs") },
  });
  settings = w;
  keepOnItsPage(w);
  closeOnCommandW(w);
  closeOnEscape(w);
  w.once("ready-to-show", () => {
    if (!hidden) w.show();
  });
  w.on("closed", () => {
    if (settings === w) settings = null;
  });
  void w.loadFile(SETTINGS_PAGE);
  return w;
}

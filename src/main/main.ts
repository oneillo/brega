// The app's main process: it opens the store, makes the window and answers
// it (ipc.ts). The window itself never touches the store.
//
// Tests and trial runs point it at a throwaway data folder and keep it off
// the screen and away from the Mac's focus (test-settings.ts, quiet.ts); the
// app people install takes neither setting, and stops, with no window, when
// told another data folder (refused-settings.ts). Electron's own files (its caches,
// and view.json with View > Appearance, appearance.ts) go in a folder inside
// the data folder, so they never depend on the app's name either, and a
// test's stay in its throwaway one.
import { app, BrowserWindow, dialog, session, type IpcMainInvokeEvent } from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { APP_NAME } from "../name.ts";
import { refusedFolder } from "../refused-settings.ts";
import { dataFolder, databaseFile, openStore, StoreError, type Store } from "../store/index.ts";
import { CHANNELS, type WindowCommand } from "../window/contract.ts";
import { applyAppearance, pageColour } from "./appearance.ts";
import { keepDailyCopies, type DailyCopies } from "./copies.ts";
import { answerWindow, type WindowAnswers } from "./ipc.ts";
import { LOCKED, keepOnItsPage } from "./locked.ts";
import { installMenu } from "./menu.ts";
import { isHidden, keepQuiet } from "./quiet.ts";
import { answerSettings } from "./settings.ts";
import { installShortcut } from "./shortcut.ts";

// Told to use another data folder, which the app people install doesn't take:
// it ends here with one plain line, before its lock, any window or Dock icon,
// and any file of its own, or a trial run would open the real tasks.
const refused = refusedFolder(process.env);
if (refused !== null) {
  process.stderr.write(`${refused}\n`);
  process.exit(2);
}

const hidden = isHidden();
const folder = dataFolder();
const PAGE = join(__dirname, "index.html");
const PAGE_URL = pathToFileURL(PAGE).href;

app.setName(APP_NAME);
app.setPath("userData", join(folder, "app"));
if (hidden) keepQuiet();

let store: Store | null = null;
let answers: WindowAnswers | null = null;
let copies: DailyCopies | null = null;
let win: BrowserWindow | null = null;
let removeShortcut: () => void = () => undefined;

/** Ask the window to do something (the menu, the shortcut). */
function send(command: WindowCommand): void {
  if (win && !win.isDestroyed()) win.webContents.send(CHANNELS.command, command);
}

function makeWindow(): BrowserWindow {
  // It opens short: a list and the detail beside it, no bigger.
  const w = new BrowserWindow({
    width: 900,
    height: 640,
    minWidth: 560,
    minHeight: 400,
    title: APP_NAME,
    show: false,
    // The list's own colour in the appearance chosen, so the window never flashes another while it loads.
    backgroundColor: pageColour(),
    webPreferences: {
      ...LOCKED,
      preload: join(__dirname, "preload.cjs"),
      backgroundThrottling: false,
    },
  });
  // The window only ever shows the app's own page.
  keepOnItsPage(w);
  w.once("ready-to-show", () => {
    if (!hidden) w.show();
  });
  w.on("closed", () => {
    if (win === w) win = null;
  });
  void w.loadFile(PAGE);
  return w;
}

/** The window, made if it was closed, and shown unless the app runs hidden. */
export function showWindow(): BrowserWindow {
  if (!win || win.isDestroyed()) win = makeWindow();
  else if (!hidden) win.show();
  return win;
}

const isOurs = (event: Pick<IpcMainInvokeEvent, "senderFrame">) => event.senderFrame?.url === PAGE_URL;

function start(): void {
  try {
    store = openStore(databaseFile(folder));
  } catch (e) {
    const message = e instanceof StoreError ? e.message : "Your tasks file couldn't be opened.";
    dialog.showErrorBox(`${APP_NAME} can't open your tasks`, message);
    app.exit(2);
    return;
  }
  answers = answerWindow(store, isOurs, () => BrowserWindow.getAllWindows().map((w) => w.webContents));
  // Settings' own page (settings.ts): where sessions work.
  answerSettings();
  // The page needs no permission: no camera, microphone, location,
  // notifications or clipboard. Electron says yes when no rule is set, so
  // every ask and every check is refused (security review, W-8).
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  // Light or dark as the person chose, before the first window, so it opens in it.
  applyAppearance();
  installMenu(send);
  removeShortcut = installShortcut({ hidden, showWindow, send });
  showWindow();
  // Today's copy of the file, and each new day's while the app runs (copies.ts). A failure is only logged.
  copies = keepDailyCopies(store);
}

// One copy of the app at a time per data folder: opening it again shows the
// window. A copy opened hidden (a test or a trial run) says so, and then the
// window stays as it is: a run nobody watches never brings it forward.
if (!app.requestSingleInstanceLock({ hidden })) {
  app.exit(0);
} else {
  app.on("second-instance", (_event, _argv, _cwd, data) => {
    if ((data as { hidden?: unknown } | null)?.hidden === true) return;
    showWindow();
  });
  app.on("activate", () => showWindow());
  // Closing the window leaves the app running (the quick-add shortcut works from any app).
  app.on("window-all-closed", () => undefined);
  app.on("will-quit", (event) => {
    // A write of the window's still waiting its turn for a busy tasks file
    // (the title, notes or day saved as the window closed): the app quits
    // once it is made or given up on (Batch 10 review, R-3).
    if (answers?.writing()) {
      event.preventDefault();
      void answers.settled().then(() => app.quit());
      return;
    }
    removeShortcut();
    answers?.stop();
    copies?.stop();
    store?.close();
  });
  void app.whenReady().then(start);
}

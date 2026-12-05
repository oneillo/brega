// The app's menu bar, in plain Mac words: the app's own menu, File > New Task
// (quick add), Edit with the usual text items plus Undo and Find, View >
// Appearance (appearance.ts), Window, and Help, which opens in a window of its
// own (help.ts). The app's menu has Settings… (Command-comma), in a window of
// its own too (settings.ts, Batch 19).
//
// Undo is the window's: with a text box being typed in, it undoes the typing
// there; otherwise it undoes the window's last change to a task (the window
// decides, src/renderer/edit/). Redo, Cut, Copy, Paste and Select All are
// the text box's own.
//
// The main window's own commands (Undo, Find) do nothing while Help or
// Settings is the window in front: a slip there must not change a task the
// person can't see.
//
// The window's keys (Batch 9, item 11, src/renderer/keys/table.ts) are in
// View (the tabs, the switch, Show Deferred) and Task (moving in the list,
// opening and closing a task, and what can be done to it). The window acts
// on those keys itself, since it knows whether a box has the keys; the menu
// shows them, and acts when the person picks an item with the pointer. View's ticks
// follow what the window shows (viewShown, from ipc.ts): the tabs and the
// switch are radio items, one of a set (Batch 25, F-21). Task's items are
// greyed when they can't act (taskMenuState, Batch 11, G-10): with nothing
// open and no row holding the keys, what changes a task; with nothing open,
// Close Task and Start (Start acts only on the open task, so the person sees it first).
// On a task waiting for the person's OK, what would change it: only its own buttons
// act on it (review, R-3). Start, while the open task's Start is greyed
// because its agent isn't on this Mac (Batch 13, L-4). Since Batch 25 (F-21):
// on a done or dropped task, what would change it; with an empty list, Open,
// Next and Previous Task. Since Batch 26 (A-5): Looks Good and Reopen, unless
// what they would act on is in Review's "Finished by agents".
import { Menu, type BaseWindow, type KeyboardEvent, type MenuItem, type MenuItemConstructorOptions } from "electron";
import { APP_NAME } from "../name.ts";
import { TASK_KEYS, VIEW_KEYS, type Key } from "../renderer/keys/table.ts";
import type { KeyCommand, TaskMenuState, ViewRequest, WindowCommand } from "../window/contract.ts";
import { appearanceMenu } from "./appearance.ts";
import { isHelpWindow, openHelp } from "./help.ts";
import { isSettingsWindow, openSettings } from "./settings.ts";
import { showFor } from "./shortcut.ts";

const separator: MenuItemConstructorOptions = { type: "separator" };

/** A menu item's click for the main window: none while Help or Settings is in front. */
const forMain =
  (fn: () => void) =>
  (_item: unknown, inFront: BaseWindow | undefined): void => {
    if (!isHelpWindow(inFront) && !isSettingsWindow(inFront)) fn();
  };

/** What the window shows now, for View's ticks. Null before it asks, and in a search. */
let shown: ViewRequest | null = null;

/**
 * View's items that are one of a set, shown as the Mac's radio items (Batch
 * 25, F-21): the tabs, and the switch. Show Deferred is a checkbox.
 */
const RADIO = new Set<KeyCommand>(["show-tasks", "show-review", "show-decisions", "show-done", "show-mine", "show-agents", "show-all"]);

/** Which of View's items are ticked for what the window shows. */
function ticked(command: KeyCommand): boolean {
  if (!shown || !("tab" in shown)) return false;
  switch (command) {
    case "show-tasks":
    case "show-review":
    case "show-decisions":
    case "show-done":
      return command === `show-${shown.tab}`;
    case "show-mine":
    case "show-agents":
    case "show-all":
      return shown.tab === "tasks" && command === `show-${shown.whose}`;
    case "show-deferred":
      return shown.tab === "tasks" && shown.showDeferred;
    default:
      return false;
  }
}

/** What the Task menu's items have to act on, as the window last said. Nothing, until it says. */
let taskState: TaskMenuState = { open: false, row: false, waiting: false, startOff: false };

/** Whether a Task menu item can act now. Moving in the list can while it has rows. */
function canAct(command: KeyCommand): boolean {
  switch (command) {
    case "open-task":
    case "next-task":
    case "previous-task":
      // An empty list has nothing to open or move to (Batch 25, F-21).
      return taskState.empty !== true;
    case "close-task":
      return taskState.open;
    case "start":
      return taskState.open && !taskState.waiting && !taskState.startOff && taskState.finished !== true;
    case "looks-good":
    case "reopen":
      // A task an agent finished, in Review, with its buttons drawn: never one waiting for the person's OK (Batch 26, A-5).
      return (taskState.open || taskState.row) && !taskState.waiting && taskState.review === true;
    case "mark-done":
    case "drop":
    case "defer-tomorrow":
    case "defer-week":
    case "defer-day":
      // A done or dropped task: only Bring back, in the window, acts on it (Batch 25, F-21).
      return (taskState.open || taskState.row) && !taskState.waiting && taskState.finished !== true;
    default:
      return true;
  }
}

/** The window says what the Task menu's items have to act on (ipc.ts): what can't act is greyed. */
export function taskMenuState(state: TaskMenuState): void {
  taskState = state;
  const menu = Menu.getApplicationMenu();
  for (const key of TASK_KEYS.flat()) {
    const item = menu?.getMenuItemById(key.command);
    if (item) item.enabled = canAct(key.command);
  }
}

/** The window asked for a list: View's ticks follow it. */
export function viewShown(request: ViewRequest): void {
  shown = request;
  retick();
}

/**
 * View's ticks, as the window shows. Electron ticks a radio item whatever
 * it is set to, so a set with none ticked (in a search; the switch off the
 * Tasks tab) needs the menu made again, with each item as it should be.
 */
function retick(): void {
  const menu = Menu.getApplicationMenu();
  let remake = false;
  for (const key of VIEW_KEYS) {
    const item = menu?.getMenuItemById(key.command);
    if (!item) continue;
    const want = ticked(key.command);
    if (item.checked === want) continue;
    if (RADIO.has(key.command) && !want) remake = true;
    else item.checked = want;
  }
  if (remake && sendToWindow) Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(sendToWindow)));
}

/**
 * A key's menu item. Picked with the pointer, it asks the main window to do
 * it. Pressed, it does nothing here: the window has already acted on the
 * key, or left it to a box the person is typing in.
 */
function keyItem(key: Key, send: (command: WindowCommand) => void, tick: boolean): MenuItemConstructorOptions {
  const main = forMain(() => send(key.command));
  return {
    id: key.command,
    label: key.label,
    accelerator: key.accelerator,
    enabled: canAct(key.command),
    ...(tick ? { type: RADIO.has(key.command) ? ("radio" as const) : ("checkbox" as const), checked: ticked(key.command) } : {}),
    click: (item: MenuItem, inFront: BaseWindow | undefined, event: KeyboardEvent) => {
      // The window decides what is ticked: once the Mac has ticked the item
      // picked, put the ticks back as the window shows until it says otherwise.
      if (tick) setImmediate(retick);
      if (event?.triggeredByAccelerator) return;
      main(item, inFront);
    },
  };
}

/** The menus, for `send` (asks the window to do something). */
export function menuTemplate(send: (command: WindowCommand) => void): MenuItemConstructorOptions[] {
  return [
    {
      id: "app-menu",
      label: APP_NAME,
      submenu: [
        { id: "about", role: "about", label: `About ${APP_NAME}` },
        separator,
        // Its own window, whether or not the main one is open (Batch 19, item 2).
        { id: "settings", label: "Settings…", accelerator: "CmdOrCtrl+,", click: () => void openSettings() },
        separator,
        { id: "services", role: "services" },
        separator,
        { id: "hide", role: "hide", label: `Hide ${APP_NAME}` },
        { id: "hide-others", role: "hideOthers" },
        // Not "show-all": that is View > All's, and the window ticks it by its id.
        { id: "unhide", role: "unhide" },
        separator,
        { id: "quit", role: "quit", label: `Quit ${APP_NAME}` },
      ],
    },
    {
      id: "file-menu",
      label: "File",
      submenu: [
        // Opens the window again if it was closed.
        { id: "new-task", label: "New Task", accelerator: "CmdOrCtrl+N", click: () => showFor("quick-add", send) },
        separator,
        { id: "close-window", role: "close", label: "Close Window" },
      ],
    },
    {
      id: "edit-menu",
      label: "Edit",
      submenu: [
        { id: "undo", label: "Undo", accelerator: "CmdOrCtrl+Z", click: forMain(() => send("undo")) },
        { id: "redo", role: "redo" },
        separator,
        { id: "cut", role: "cut" },
        { id: "copy", role: "copy" },
        { id: "paste", role: "paste" },
        { id: "select-all", role: "selectAll" },
        separator,
        { id: "find", label: "Find", accelerator: "CmdOrCtrl+F", click: forMain(() => send("search")) },
      ],
    },
    {
      id: "view-menu",
      label: "View",
      submenu: [
        ...VIEW_KEYS.slice(0, 3).map((key) => keyItem(key, send, true)),
        separator,
        ...VIEW_KEYS.slice(3).map((key) => keyItem(key, send, true)),
        separator,
        appearanceMenu(),
      ],
    },
    {
      id: "task-menu",
      label: "Task",
      submenu: TASK_KEYS.flatMap((group, i) => [...(i > 0 ? [separator] : []), ...group.map((key) => keyItem(key, send, false))]),
    },
    {
      id: "window-menu",
      label: "Window",
      role: "windowMenu",
      submenu: [{ id: "minimize", role: "minimize" }, { id: "zoom", role: "zoom" }, separator, { id: "front", role: "front" }],
    },
    {
      id: "help-menu",
      label: "Help",
      role: "help",
      // Its own window, whether or not the main one is open.
      submenu: [{ id: "help", label: `${APP_NAME} Help`, click: () => void openHelp() }],
    },
  ];
}

/** What asks the window to do something, kept so the menu can be made again (retick). */
let sendToWindow: ((command: WindowCommand) => void) | null = null;

/** Set the menu bar. `send` asks the window to do something. */
export function installMenu(send: (command: WindowCommand) => void): void {
  sendToWindow = send;
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(send)));
}

// What the Settings window (src/main/settings.ts) and the main process say
// to each other, and the words it shows (Batch 19, item 2). Its one setting
// is the folder sessions work in: the work-folder file in the data folder.
//
// Only the person sets it, in this window. The page asks with no argument:
// the main process opens the Mac's own folder picker, judges the folder
// picked (judgeWorkFolder in src/launch/setup.ts, the one judge) and writes
// the file only if it is accepted (src/main/work-folder.ts). No path ever
// comes from the page. Only types, words and the channel names here: this
// file is in both the main process's bundle and the page's.
import { APP_NAME } from "../name.ts";
import type { WorkFolderRefusal } from "../launch/setup.ts";
// Types only: src/reminders/types.ts reads files, and this file is in the page's bundle too.
import type { ListRole, ReminderList } from "../reminders/types.ts";
// Types only: src/launch/own-scheduler.ts runs launchctl.
import type { SchedulerState } from "../launch/own-scheduler.ts";
import type { Held } from "../launch/scheduler.ts";

/** The folder sessions work in now, as the person reads it ("~/Projects"). Null: none is chosen, so the home folder. */
export interface WorkFolderShown {
  folder: string | null;
  /** Only when the folder chosen can't be used any more (gone, say): the line that says so (B39-5). */
  lost?: string;
}

/** What came of Choose: the folder as it is now, whatever happened, and why it was refused, if it was. */
export interface WorkFolderChoice extends WorkFolderShown {
  outcome: "chosen" | "cancelled" | "refused";
  /** Plain words for the person, only when refused. */
  message: string | null;
}

/**
 * One Reminders row as the person sees it (Batch 33): the list kept by its
 * ID, with its name as Reminders has it now (or as last seen, while Reminders
 * can't be asked), and whether it is gone from Reminders. Null: None.
 */
export interface ListShown {
  id: string;
  name: string;
  gone: boolean;
}

/** The Reminders part: both rows, the person's lists for the menus, and one line, if any. */
export interface RemindersShown {
  personal: ListShown | null;
  shared: ListShown | null;
  /** Every list the person has, for the menus. Null until Brega has access (or while Reminders can't be asked). */
  lists: ReminderList[] | null;
  /** One line: no access, Reminders couldn't be reached, or a new list's name refused. */
  message: string | null;
}

/**
 * What the person picked in a row's menu. Only these are read: anything
 * else sent with them is ignored.
 * - none: None.
 * - ask: "Choose a list…", before Brega has access: asks macOS, then the menu fills.
 * - list: one of the person's lists, by its ID; it must be one Reminders has
 *   now.
 * - new: a new list with the name the person typed.
 */
export type ListChoice = { kind: "none" } | { kind: "ask" } | { kind: "list"; id: string } | { kind: "new"; name: string };

/**
 * The hand-offs row (Batch 38): who starts hand-offs on this Mac, whether
 * Brega's own scheduler is on, and whether its switch can be used now.
 */
export interface SchedulerShown {
  state: SchedulerState;
  on: boolean;
  /** Off and greyed while the heartbeat's job starts them, or the app's command isn't there. */
  canSwitch: boolean;
  /** Why the last switch didn't take, in plain words, or null. */
  message: string | null;
  /** What the last check of hand-offs couldn't do, in the last 2 hours, or null (B39-3). */
  held: Held | null;
}

/** What the Settings page reaches as `window.settings`. */
export interface SettingsApi {
  workFolder(): Promise<WorkFolderShown>;
  /** Opens the Mac's folder picker. Only while the person's click or key press is in effect. */
  chooseWorkFolder(): Promise<WorkFolderChoice>;
  /** The Reminders part now. Never asks macOS for access. */
  reminders(): Promise<RemindersShown>;
  /** A row's pick. Only once the person has clicked or pressed a key in the window; may ask macOS for access. */
  chooseList(role: ListRole, choice: ListChoice): Promise<RemindersShown>;
  /** The hand-offs row now. */
  scheduler(): Promise<SchedulerShown>;
  /** Switch Brega's own scheduler on or off. Only while the person's click or key press is in effect. */
  switchScheduler(on: boolean): Promise<SchedulerShown>;
}

/** The channels between the Settings page's bridge and the main process. */
export const SETTINGS_CHANNELS = {
  workFolder: "settings:work-folder",
  chooseWorkFolder: "settings:choose-work-folder",
  reminders: "settings:reminders",
  chooseList: "settings:choose-list",
  scheduler: "settings:scheduler",
  switchScheduler: "settings:switch-scheduler",
} as const;

/** The window's title, as the menu names it. */
export const SETTINGS_TITLE = "Settings";

export const WORK_FOLDER_WORDS = {
  label: "Sessions work in",
  choose: "Choose…",
  /** Choose's name for VoiceOver: what it chooses (Batch 25, F-27). */
  chooseName: "Choose the folder sessions work in",
  /** The row's value when no folder is chosen. */
  home: "Your home folder",
  /** Under a chosen folder: running sessions keep theirs. */
  chosenNote: "A change applies to sessions started after it.",
  /** Under "Your home folder". */
  homeNote: "Hand-offs won't start until you choose a folder inside it.",
  /** The picker's own words. */
  pickerMessage: "Choose the folder sessions work in. It must be inside your home folder.",
  pickerButton: "Choose",
} as const;

/**
 * Why a folder can't be used, after "<the folder> can't be used: ", naming
 * only what applies to the folder picked (Batch 25, F-27). `folder` is the
 * folder as the person reads it ("~/.ssh").
 */
function reason(why: WorkFolderRefusal, folder: string): string {
  switch (why) {
    case "blank":
    case "not-full":
      return "no folder was named.";
    case "characters": {
      const odd = /[{}*?[\]\\]/.exec(folder)?.[0];
      const what = folder !== folder.trim() ? "starts or ends with a space" : /[\r\n]/.test(folder) ? "has a line break in it" : `has ${odd === undefined ? "a character" : `"${odd}"`} in it`;
      return `its name ${what}, which ${APP_NAME} can't use.`;
    }
    case "missing":
      return "it isn't there.";
    case "home":
      return "choose a folder inside it.";
    case "outside-home":
      // Inside the home folder by its name, yet refused: a link out of it.
      return folder.startsWith("~/") ? "it is a link to a place outside your home folder." : "it isn't inside your home folder.";
    case "data":
      return `it is where ${APP_NAME} keeps your tasks.`;
    case "former":
      return "it is a folder your tasks were moved out of.";
    case "former-unreadable":
      return `${APP_NAME} can't read its list of the folders your tasks were moved out of, so it can't check this one.`;
    case "fenced":
      return "agents are kept out of it.";
    case "unwritable":
      return "it holds files that run commands as you, like git's settings and hooks, so agents can't write there.";
    case "git-folder":
      return "it is a .git folder or inside one, where git keeps files that run commands as you, so agents can't write there.";
    case "claude-folder":
      return "it is a project's .claude folder or inside one, which holds its agents' settings and instructions, so agents can't write there.";
  }
}

/**
 * The folder chosen can't be used any more (B39-5): it was renamed or moved,
 * say. `folder` is as the file names it ("~/Projects"). Sessions the person
 * starts work in the home folder meanwhile, so it says so.
 */
export function lostWords(why: WorkFolderRefusal, folder: string): string {
  const what = why === "missing" ? "isn't there any more." : `can't be used: ${why === "not-full" ? "it isn't a full path." : reason(why, folder)}`;
  return `Your work folder, ${folder}, ${what} Sessions you start work in your home folder until you choose one.`;
}

/** The refusal, in plain words, naming the folder picked. Nothing was changed. */
export const refusalWords = (why: WorkFolderRefusal, folder: string) =>
  `${why === "home" ? "Your home folder" : folder} can't be used: ${reason(why, folder)} Nothing was changed.`;

/** The file couldn't be written. */
export const NOT_SAVED = `${APP_NAME} couldn't save your choice. Nothing was changed.`;

/** A new list was made in Reminders, but the file that names it couldn't be written. */
export const LIST_MADE_NOT_SAVED = `The new list is in Reminders, but ${APP_NAME} couldn't save your choice. Pick it in the menu to try again.`;

/** Choose was asked for without the person's click or key press. */
export const NOT_CLICKED = "A folder is chosen only with the Choose button.";

/** The longest name a new Reminders list may have, in characters as a person counts them. */
export const LIST_NAME_CAP = 100;

/** The Reminders part's words (Batch 33). */
export const REMINDERS_WORDS = {
  heading: "Reminders",
  rows: { personal: "Personal list", shared: "Shared list" } satisfies Record<ListRole, string>,
  none: "None",
  /** Before Brega has access: picking it is what asks macOS. */
  chooseList: "Choose a list…",
  newList: "New list…",
  /** A list no longer in Reminders, by its name last seen: first, so a long name can't push it out of sight. */
  gone: (name: string) => `Gone from Reminders: ${name}`,
  /** The one line under the rows. */
  sharedNote: `The shared list is shared in Reminders, not by ${APP_NAME}. A new list is yours alone until you share it there.`,
  /** The new list's name box, and its buttons. */
  namePlaceholder: "Name of the new list",
  nameLabel: (row: string) => `Name of the new ${row.toLowerCase()}`,
  make: "Make",
  makeName: (row: string) => `Make the new ${row.toLowerCase()}`,
  cancel: "Cancel",
  cancelName: (row: string) => `Cancel the new ${row.toLowerCase()}`,
} as const;

/** Brega has no access to Reminders: refused, turned off, or not the person's to give. */
export const NO_ACCESS = `${APP_NAME} has no access to Reminders. Turn it on in System Settings > Privacy & Security > Reminders.`;

/**
 * A list is picked, but Brega's access was never given, or a new build lost
 * it. Picking the list again changes nothing (it is already picked), so this
 * names the step that asks. The same words in Settings and in `tasks doctor`.
 */
export const ACCESS_AGAIN = `${APP_NAME} needs access to Reminders again: in ${APP_NAME}'s Settings, pick ${REMINDERS_WORDS.chooseList} in a list's menu, and allow it when macOS asks.`;

/** The helper didn't answer, or answered with an error. */
export const NOT_REACHED = `${APP_NAME} couldn't reach Reminders just now. Your lists are kept as they were.`;

/** A new list's name, refused. */
export const NO_NAME = "A new list needs a name.";
export const NAME_TOO_LONG = `A list's name can be at most ${LIST_NAME_CAP} characters.`;

/** A pick sent before the person had clicked or pressed a key in the window. */
export const LIST_NOT_CLICKED = "A list is picked only by you, in this window.";

/** The hand-offs row's words (Batch 38). "The heartbeat" is the owner's own scheduler, as the rest of Brega names it. */
export const SCHEDULER_WORDS = {
  heading: "Hand-offs",
  label: "Start hand-offs at their time",
  /** The one line under the switch: who starts them on this Mac. */
  notes: {
    own: `${APP_NAME} checks every 30 minutes, also while its window is closed, and starts the ones that are due.`,
    aside: `The heartbeat's job starts them, so ${APP_NAME}'s own steps aside. You can turn this off.`,
    heartbeat: "The heartbeat's job starts them on this Mac, so this stays off.",
    other: "Something else on this Mac checked for them in the last 2 hours. Turn this on only if that stops.",
    none: "Handed-off tasks won't start on their own.",
    "no-app": `Handed-off tasks won't start on their own. To turn this on, put ${APP_NAME} in Applications first.`,
  } satisfies Record<SchedulerState, string>,
  /**
   * In the place of notes.own while no folder is chosen above, as on a new Mac: a hand-off never starts in the home folder (B40-5).
   * "hand-offs" with a hyphen that never breaks the line (U+2011), so Settings' fixed width doesn't split the word (B40R-8).
   */
  ownNoFolder: `${APP_NAME} checks every 30 minutes, also while its window is closed, but hand\u2011offs wait until you choose a folder above.`,
  /** A second line, while the last check couldn't do its work (B39-3). The same words in doctor. */
  held: {
    "usage-unread": "At the last check, Claude Code's usage couldn't be read, so hand-offs wait. Is it signed in with your plan?",
    failed: "At the last check, hand-offs couldn't start. To see why, run tasks start-handoffs in Terminal. It also starts any hand-off that is due.",
    unknown: `${APP_NAME} can't tell how the last check went. To see, run tasks start-handoffs in Terminal. It also starts any hand-off that is due.`,
  } satisfies Record<Held, string>,
} as const;

/** The switch was used without the person's click or key press. */
export const SCHEDULER_NOT_CLICKED = "This is turned on or off only with its switch.";

/** The switch didn't take: why, after "Couldn't turn it on: ". Nothing was changed. */
export const schedulerRefused = (on: boolean, why: string) => `Couldn't turn it ${on ? "on" : "off"}: ${why}. Nothing was changed.`;

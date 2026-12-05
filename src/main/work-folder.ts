// The folder sessions work in, chosen in the Settings window (Batch 19,
// item 2; the window is src/main/settings.ts). Nothing of Electron's here,
// so the tests can call it whole.
//
// Only the person sets it. The page's two calls take nothing, and the
// answers below ignore anything sent with them: the folder comes only from
// the Mac's own folder picker, which the main process opens (`pick`). It is
// judged by the one judge (judgeWorkFolder in src/launch/setup.ts) and the
// file is written only if it is accepted: into a new file in the data
// folder, then renamed over the work-folder file, so a start never reads half
// a line. Refused, or not saved, the file is left as it was.
//
// The guard doesn't change: every start still reads the file through
// workFolder (setup.ts), judged again there, so a session nobody watches gets
// the same places as with a file written by hand.
import { randomBytes } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chosenWorkFolder, judgeWorkFolder, namedWorkFolder, WORK_FOLDER_FILE } from "../launch/setup.ts";
import { lostWords, NOT_SAVED, refusalWords, type WorkFolderChoice, type WorkFolderShown } from "../window/settings.ts";

/** A folder as the person reads it: the home folder as "~". */
export function shownFolder(folder: string, home: string): string {
  if (folder === home) return "~";
  return folder.startsWith(`${home}/`) ? `~/${folder.slice(home.length + 1)}` : folder;
}

/**
 * The folder sessions work in now: the one the file names, if Brega can use
 * it. One chosen that Brega can't use any more (gone, say) is told apart
 * from none chosen, in words naming it (B39-5).
 */
export function workFolderShown(data: string, home: string): WorkFolderShown {
  const chosen = chosenWorkFolder(data, home);
  if (chosen === null) return { folder: null };
  if ("folder" in chosen) return { folder: shownFolder(chosen.folder, home) };
  const named = chosen.line.startsWith("~/") ? chosen.line : shownFolder(chosen.line, home);
  return { folder: null, lost: lostWords(chosen.refused, named) };
}

/** Where the data folder and the home folder are, read at each call. */
export interface Places {
  data: string;
  home: string;
}

/**
 * The Mac's folder picker, opened by the main process at `start`: the
 * folder picked, or null when the person cancelled.
 */
export type Picker = (start: string) => Promise<string | null>;

/**
 * Open the picker and keep the folder picked, if the judge accepts it.
 * Takes no folder: only the picker gives one.
 */
export async function chooseWorkFolder(places: Places, pick: Picker): Promise<WorkFolderChoice> {
  const { data, home } = places;
  const now = () => workFolderShown(data, home);
  const picked = await pick(namedWorkFolder(data, home) ?? home);
  if (picked === null) return { outcome: "cancelled", message: null, ...now() };
  // The line as the file keeps it: "~/Projects" for a folder in the home folder, as one written by hand would be.
  const line = picked.startsWith(`${home}/`) ? `~/${picked.slice(home.length + 1)}` : picked;
  const judged = judgeWorkFolder(line, data, home);
  if ("refused" in judged) return { outcome: "refused", message: refusalWords(judged.refused, shownFolder(picked, home)), ...now() };
  const temp = join(data, `.${WORK_FOLDER_FILE}-${randomBytes(6).toString("hex")}`);
  try {
    writeFileSync(temp, `${line}\n`, { flag: "wx" });
    renameSync(temp, join(data, WORK_FOLDER_FILE));
  } catch {
    rmSync(temp, { force: true });
    return { outcome: "refused", message: NOT_SAVED, ...now() };
  }
  return { outcome: "chosen", message: null, ...now() };
}

/** What the main process's handlers get from Electron: only where the call came from is read. */
export interface Caller {
  senderFrame?: { url?: string } | null;
}

/**
 * The Settings window's two answers. `isOurs` says whether a call came from
 * the Settings page. Each answer reads only who called: anything sent with
 * the call is ignored. One picker at a time: Choose while it is open
 * changes nothing.
 */
export function settingsAnswers(isOurs: (caller: Caller) => boolean, places: () => Places, pick: Picker) {
  let picking = false;
  const ours = (caller: Caller) => {
    if (!isOurs(caller)) throw new Error("Not the app's own Settings window.");
  };
  return {
    workFolder(caller: Caller): WorkFolderShown {
      ours(caller);
      const { data, home } = places();
      return workFolderShown(data, home);
    },
    async chooseWorkFolder(caller: Caller): Promise<WorkFolderChoice> {
      ours(caller);
      const where = places();
      if (picking) return { outcome: "cancelled", message: null, ...workFolderShown(where.data, where.home) };
      picking = true;
      try {
        return await chooseWorkFolder(where, pick);
      } finally {
        picking = false;
      }
    },
  };
}

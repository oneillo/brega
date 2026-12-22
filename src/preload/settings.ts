// The Settings window's bridge (src/main/settings.ts): the page gets
// `window.settings` (src/window/settings.ts) and nothing else of Electron's.
// The folder's calls send nothing: what the page passes is never read, and
// Choose asks only while the person's click or key press is in effect. A
// Reminders pick sends its row and what was picked, which the main process
// checks (src/main/reminder-lists.ts), and only once the person has clicked
// or pressed a key in this window: a pick from the page's script alone, as
// it loads, never reaches macOS's access prompt. The hand-offs switch sends
// only on or off, and only while the person's click or key press is in effect.
import { contextBridge, ipcRenderer } from "electron";
import type { ListRole } from "../reminders/types.ts";
import {
  LIST_NOT_CLICKED,
  NOT_CLICKED,
  SCHEDULER_NOT_CLICKED,
  SETTINGS_CHANNELS,
  type ListChoice,
  type RemindersShown,
  type SchedulerShown,
  type SettingsApi,
  type WorkFolderChoice,
} from "../window/settings.ts";

/**
 * Whether the person's own click or key press is in effect: the page's user
 * activation, which only real input sets. The bridge's own world reads it,
 * so the page's script can't fake it.
 */
const byHisHand = () => navigator.userActivation?.isActive === true;

/**
 * Whether the person has clicked or pressed a key in this window since it
 * opened. A menu's pick can come long after the click that opened it (the
 * Mac's menu stays open while the person reads it), so a pick asks only this.
 */
const touchedByHim = () => navigator.userActivation?.hasBeenActive === true;

const api: SettingsApi = {
  workFolder: () => ipcRenderer.invoke(SETTINGS_CHANNELS.workFolder),
  async chooseWorkFolder(): Promise<WorkFolderChoice> {
    if (byHisHand()) return ipcRenderer.invoke(SETTINGS_CHANNELS.chooseWorkFolder);
    const now = await api.workFolder();
    return { outcome: "refused", message: NOT_CLICKED, ...now };
  },
  reminders: () => ipcRenderer.invoke(SETTINGS_CHANNELS.reminders),
  async chooseList(role: ListRole, choice: ListChoice): Promise<RemindersShown> {
    if (touchedByHim()) return ipcRenderer.invoke(SETTINGS_CHANNELS.chooseList, role, choice);
    return { ...(await api.reminders()), message: LIST_NOT_CLICKED };
  },
  scheduler: () => ipcRenderer.invoke(SETTINGS_CHANNELS.scheduler),
  // Brega's own scheduler runs as the person every 30 minutes: only their own click or key press switches it (Batch 38).
  async switchScheduler(on: boolean): Promise<SchedulerShown> {
    if (byHisHand()) return ipcRenderer.invoke(SETTINGS_CHANNELS.switchScheduler, on === true);
    return { ...(await api.scheduler()), message: SCHEDULER_NOT_CLICKED };
  },
};

contextBridge.exposeInMainWorld("settings", api);

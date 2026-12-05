// Settings naming the two lists, written into a test's throwaway data folder
// as Settings writes them (src/main/reminder-lists.ts), by ID.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { REMINDER_LISTS_FILE, type ChosenLists } from "../../src/reminders/types.ts";

export function chooseLists(folder: string, chosen: ChosenLists): void {
  writeFileSync(join(folder, REMINDER_LISTS_FILE), JSON.stringify(chosen));
}

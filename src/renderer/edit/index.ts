// Working with tasks: quick add and search (tools.ts), the parts of a task
// you can change and defer (fields.ts), the done box and dragging on the
// rows (rows.ts), and undo (edits.ts). Mark done, Drop and Bring back are in
// the open task's row of actions (src/renderer/start/), through these edits.
//
// Draw only into #tools and #detail-fields, and add behaviour to the rows
// the lists draw by listening on shell.parts.view (the markup the lists keep
// for you is described in src/renderer/lists/index.ts).
//
// The keys T, W and D (defer) and Escape (leave a search) are the window's
// keys' since Batch 9 (src/renderer/keys/), with the rest of them: they use
// focusDefer and leaveSearch below. Return in Defer until, reached with D,
// gives the keys back to the list, so Command-Z undoes that defer too.
// Reached with Tab, it keeps them, as Due does (Batch 11, G-5). Command-Z (Edit >
// Undo) undoes the window's last change, except in a text box, where it
// undoes the typing.
import type { WindowCommand } from "../../window/contract.ts";
import { keyWords, QUICK_ADD_KEYS } from "../keys/table.ts";
import type { Shell } from "../shell/shell.ts";
import { typing } from "./dom.ts";
import { createEdits } from "./edits.ts";
import { createFields, type Fields } from "./fields.ts";
import { installRows } from "./rows.ts";
import { installTools, type Tools } from "./tools.ts";

/** What macOS said when the quick-add keys were taken. */
export const KEYS_TAKEN = `${keyWords(QUICK_ADD_KEYS)} is taken by another app, so it can't open quick add from other apps. Here, Command-N opens it.`;

let parts: { fields: Fields; tools: Tools } | null = null;

export function installEditing(shell: Shell): void {
  const edits = createEdits(shell);
  const tools = installTools(shell, edits);
  const fields = createFields(shell, edits);
  installRows(shell, edits);
  parts = { fields, tools };

  shell.api.onCommand((command: WindowCommand) => {
    switch (command) {
      case "quick-add":
        return tools.focusQuickAdd();
      case "search":
        return tools.focusSearch();
      case "undo":
        // In a text box, the box's own undo.
        if (typing()) document.execCommand("undo");
        else void edits.undo();
        return;
      case "keys-taken":
        return shell.say(KEYS_TAKEN, "failed");
    }
  });
}

/** Put the keys in the open task's Defer until (the key D). */
export const focusDefer = (): void => parts?.fields.focusDefer();

/** Go back from a search to where the person was. False when there was no search (Escape). */
export const leaveSearch = (): boolean => parts?.tools.leaveSearch() ?? false;

export function renderFields(_shell: Shell): void {
  parts?.fields.render();
  parts?.tools.render();
}

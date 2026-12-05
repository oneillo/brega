// The window's starting point: it makes the shell (shell.ts) and gives it
// what draws each part: the lists (src/renderer/lists/, item 2) and editing
// (src/renderer/edit/, item 3).
import { APP_NAME } from "../../name.ts";
import type { WindowApi } from "../../window/contract.ts";
import { installDecisions, renderDecision } from "../decisions/index.ts";
import { installEditing, renderFields } from "../edit/index.ts";
import { installKeys } from "../keys/index.ts";
import { installMenuState } from "../keys/menu.ts";
import { firstRequest, installLists, renderFacts, renderTabs, renderView } from "../lists/index.ts";
import { installStart, renderStart } from "../start/index.ts";
import { renderTrail } from "../trail/index.ts";
import { installWaiting } from "../waiting/index.ts";
import { installReminders, renderReminder } from "../waiting/reminders.ts";
import { installDivider } from "./divider.ts";
import { installScene } from "./scene.ts";
import { createShell } from "./shell.ts";

declare global {
  interface Window {
    tasks: WindowApi;
  }
}

document.title = APP_NAME;
const layout = installDivider();
/** Tells the Task menu what it can act on (Batch 11, G-10): after every redraw too. */
let tellMenu = () => {};
/** Shows the day's scene in the empty pane (Batch 16, item 3): after every redraw, so midnight changes it. */
let showScene: ReturnType<typeof installScene> = () => {};
const shell = createShell(window.tasks, {
  tabs: renderTabs,
  view: renderView,
  facts: renderFacts,
  fields: renderFields,
  start: renderStart,
  trail: renderTrail,
  reminder: renderReminder,
  decision: renderDecision,
  layout: (s) => {
    showScene(s.state.view);
    layout.update();
    tellMenu();
  },
});
// The scene in the empty pane (Batch 12, item 1), after the shell has put its words there.
showScene = installScene();
installLists(shell);
installEditing(shell);
installStart(shell);
installWaiting(shell);
installReminders(shell);
installDecisions(shell);
// The window's keys (Batch 9, item 11), after the parts they work with.
installKeys(shell);
tellMenu = installMenuState(shell);
window.tasks.onChanged(() => void shell.reload());
// Tasks, with the switch where the person left it.
void shell.show(firstRequest());

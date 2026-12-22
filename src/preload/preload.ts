// The bridge between the window and the main process: the window gets
// `window.tasks` (src/window/contract.ts) and nothing else of Electron's.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import { CHANNELS, menuStateOf, type ActionResult, type WindowApi, type WindowCommand } from "../window/contract.ts";

/**
 * Whether the person's own click or key press is in effect: the page's user
 * activation, which only real input sets and which lasts a few seconds. The
 * bridge's own world reads it, so the page's script can't fake it.
 */
const byHisHand = () => navigator.userActivation?.isActive === true;

const notClicked: ActionResult = { ok: false, code: "invalid", message: "A link opens only when you click it." };

/** An answer to a decision goes only with the person's own click or key press on its button (Batch 36): never from the page's script alone. */
const notAnswered: ActionResult = { ok: false, code: "invalid", message: "An answer goes only when you click it." };

const api: WindowApi = {
  view: (request, aside) => ipcRenderer.invoke(CHANNELS.view, request, aside === true),
  detail: (id) => ipcRenderer.invoke(CHANNELS.detail, id),
  change: (change) => ipcRenderer.invoke(CHANNELS.change, change),
  agents: () => ipcRenderer.invoke(CHANNELS.agents),
  start: (id, agent) => ipcRenderer.invoke(CHANNELS.start, id, agent),
  showInRex: (sessionId) => ipcRenderer.invoke(CHANNELS.showInRex, sessionId),
  review: (action) => ipcRenderer.invoke(CHANNELS.review, action),
  // Batch 9, item 8: only while the person's click is in effect (the main process checks the rest).
  openLink: (id, target) => (byHisHand() ? ipcRenderer.invoke(CHANNELS.openLink, id, target) : Promise.resolve(notClicked)),
  onChanged(fn) {
    const listener = () => fn();
    ipcRenderer.on(CHANNELS.changed, listener);
    return () => void ipcRenderer.removeListener(CHANNELS.changed, listener);
  },
  onCommand(fn) {
    const listener = (_event: IpcRendererEvent, command: WindowCommand) => fn(command);
    ipcRenderer.on(CHANNELS.command, listener);
    return () => void ipcRenderer.removeListener(CHANNELS.command, listener);
  },
  // Batch 11, G-10: one way, nothing to wait for.
  menuState: (state) => ipcRenderer.send(CHANNELS.menuState, menuStateOf(state)),
  // Batch 29: one way too; the main process writes it in its turn.
  opened: (id) => ipcRenderer.send(CHANNELS.opened, id),
  // Batch 36, item 2: answered in src/main/ipc.ts (src/main/decisions.ts).
  decision: (id) => ipcRenderer.invoke(CHANNELS.decision, id),
  decide: (action) => (action?.op === "answer" && !byHisHand() ? Promise.resolve(notAnswered) : ipcRenderer.invoke(CHANNELS.decide, action)),
  openDecisionFile: (id, target) => (byHisHand() ? ipcRenderer.invoke(CHANNELS.openDecisionFile, id, target) : Promise.resolve(notClicked)),
};

contextBridge.exposeInMainWorld("tasks", api);

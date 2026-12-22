// Test and trial runs (test-settings.ts, "hidden") happen while you use the Mac, so
// they must never take its focus: no Dock icon, no window on screen, no app
// brought to the front, no question asked, and nothing opened in another
// app. A test that wants to see one of these replaces it with its own
// stand-in. Adapted from Corillo's src/main/quiet.ts.
import { app, BrowserWindow, dialog, shell } from "electron";
import { testSetting } from "../test-settings.ts";

/** Whether a test or a trial run asked for a hidden app. Never in the app people install. */
export const isHidden = (env: NodeJS.ProcessEnv = process.env) => testSetting(env, "hidden") === "1";

export function keepQuiet(): void {
  // An accessory app has no Dock icon and isn't brought to the front.
  app.setActivationPolicy("accessory");
  app.dock?.hide();
  const cancelOf = (args: unknown[]) => {
    const options = args.find((a): a is { cancelId?: number } => typeof a === "object" && a !== null && "message" in a);
    return options?.cancelId ?? 0;
  };
  // A question nobody answered gets its Cancel button, rather than a window on screen.
  dialog.showMessageBox = (async (...args: unknown[]) => ({ response: cancelOf(args), checkboxChecked: false })) as typeof dialog.showMessageBox;
  dialog.showMessageBoxSync = ((...args: unknown[]) => cancelOf(args)) as typeof dialog.showMessageBoxSync;
  dialog.showErrorBox = () => undefined;
  dialog.showOpenDialog = (async () => ({ canceled: true, filePaths: [] })) as typeof dialog.showOpenDialog;
  dialog.showSaveDialog = (async () => ({ canceled: true, filePath: "" })) as typeof dialog.showSaveDialog;
  // Nothing opens in another app: not a browser, Finder or Rex.
  shell.openPath = async () => "";
  shell.openExternal = async () => undefined;
  shell.showItemInFolder = () => undefined;
  // Nothing brings any app to the front.
  app.focus = () => undefined;
  app.show = () => undefined;
  // No window shows or comes forward either, even from a call that forgot to
  // check for a hidden run. This doesn't cover a window made with
  // `show: true`: every window here is made with `show: false`.
  const proto = BrowserWindow.prototype;
  proto.show = () => undefined;
  proto.showInactive = () => undefined;
  proto.focus = () => undefined;
  proto.moveTop = () => undefined;
}

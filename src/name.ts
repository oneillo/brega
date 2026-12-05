// The name you see, in one place: Brega. Change
// it here and nothing else moves. The app's ID, its data folder, the command's
// name and the connector's name never depend on it, so a new name never
// strands your tasks or breaks an agent's tools.

/** The name shown in the window, the menu, the Dock, help and messages. */
export const APP_NAME = "Brega";

/**
 * The app's ID, and so the name of its data folder. Fixed: changed once, on
 * 2026-11-17, from the ID it was first built under, when the tasks moved
 * to this folder (Batch 19). It never changes with the name.
 */
export const APP_ID = "app.brega.tasks";

/** The command line's name, as typed in a terminal. Fixed. */
export const COMMAND = "tasks";

/**
 * The name the connector is registered under in Claude Code. Agents see its
 * tools as mcp__tasks__add_task and so on, so it is fixed: renaming the app
 * must not rename their tools.
 */
export const CONNECTOR = "tasks";

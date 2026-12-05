// Whose connector Claude Code has under the name "tasks" (Batch 39, B39-7),
// from what `claude mcp get tasks` printed. "tasks" is a plain name, so a
// stranger may already have one of another to-do service's. Setup replaces
// only Brega's own, and doctor says which it found.
//
// Brega's own is judged by its shape, not only by this copy's paths: a
// program inside an app at Contents/MacOS/Brega, running that app's
// Contents/Resources/app/dist/connector.cjs. So a registration made by an
// older Brega, from an app since moved, still counts as Brega's.
import { APP_NAME, CONNECTOR } from "../name.ts";
import { appParts, tilde, type AppParts } from "./places.ts";

export interface ConnectorOwner {
  /** "this": this app's own; "brega": one of Brega's from another place; "other": not Brega's. */
  owner: "this" | "brega" | "other";
  /**
   * What it runs, as Claude Code printed it, cut short and on one line: its
   * command, or for one reached over the web only its address's site (a key
   * may sit in the rest). Null when it printed neither.
   */
  runs: string | null;
}

/**
 * The end of a Brega app's program and connector paths, from the app's own
 * folder name on: ".app/Contents/MacOS/Brega". It holds the app's name and
 * the path dist/connector.cjs, so if either ever changes, an older Brega's
 * connector would read as someone else's, and setup would stop and say so
 * until it is removed by hand (review B39R-6).
 */
const SHAPE = (() => {
  const parts = appParts("/x.app");
  return { binary: parts.binary.slice("/x".length), connector: parts.connector.slice("/x".length) };
})();

/** One of Claude Code's "  Name: value" lines, or null. */
function field(said: string, name: string): string | null {
  const m = new RegExp(`^\\s*${name}:[ \\t]*(.*?)\\s*$`, "m").exec(said);
  return m && m[1] !== "" ? m[1]! : null;
}

/** A value for a plain line: no control characters, at most 200 characters, the home folder as ~. */
function oneLine(text: string): string {
  const plain = tilde(text.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim());
  return plain.length > 200 ? `${plain.slice(0, 199)}…` : plain;
}

/** Whose the connector is, from `claude mcp get`'s words, for this app. */
export function connectorOwner(said: string, app: AppParts): ConnectorOwner {
  if (said.includes(app.binary) && said.includes(app.connector)) return { owner: "this", runs: null };
  const command = field(said, "Command");
  const args = field(said, "Args");
  if (command !== null && args !== null && command.endsWith(SHAPE.binary) && args.endsWith(SHAPE.connector)) return { owner: "brega", runs: null };
  if (command !== null) return { owner: "other", runs: oneLine(command) };
  return { owner: "other", runs: site(field(said, "URL")) };
}

/** Only the site of a web address (a key may sit in its path or query), or null. */
function site(url: string | null): string | null {
  try {
    return url === null ? null : oneLine(new URL(url).origin);
  } catch {
    return null;
  }
}

/** Whose it seems to be, after `a connector called "tasks" `. */
export const whoseWords = (runs: string | null) => (runs === null ? `that isn't ${APP_NAME}'s` : `that runs ${runs}, not ${APP_NAME}'s`);

/** The way out, by hand, before "run setup". */
export const REMOVE_IT = `To use ${APP_NAME}'s, remove that one (claude mcp remove ${CONNECTOR}), then run setup`;

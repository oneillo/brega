// Talking to Rex through its rex command (Rex's own help: `rex --help`,
// `rex run --help`, `rex window new --help`, `rex skill show`, read
// 2026-11-12). What is used:
// - `rex ls --json`: the sessions, with their labels.
// - `rex new <label> --window=<tab> --json -c <folder> -- <command>`: a new
//   session with one tab. It doesn't ask the app to show it.
// - `rex window new -s <session> <tab> --focus=false --json -c <folder> --
//   <command>`: a new tab in that session, leaving the one in front alone.
//   The tab's pane closes when its command ends (unless the command fails at
//   once: Rex then keeps it open so the error can be read).
// - `rex block ls -A -q --short=false`: the full ID of every pane there is.
// - `rex block inspect <pane> --json`: its session and its tab.
// - `rex focus -s <session> <pane>`, and the app's action `session.select`
//   (`rex do`): show that tab, for "Show in Rex". The app takes actions only
//   while its Remote Control setting is on; `rex window ls -s <session>
//   --json` then gives the tab's name and place, to say which to click.
// - `rex block close <pane>`: close a pane that never started its program.
// Every call says --autostart=false: when Rex isn't running, a call fails
// plainly rather than start a Rex server nobody asked for. Each runs with a
// cleared environment (as the heartbeat does), so nothing of the app's own
// reaches the pane it opens, and with a time limit.

import { execFile } from "node:child_process";
import { homedir, tmpdir, userInfo } from "node:os";

/** Rex's session that Start's tabs go in. */
export const REX_SESSION = "Tasks";

/** How long one rex call may take. */
const REX_WAIT_MS = 15_000;

/** A rex call that didn't work. Its message is one plain line. */
export class RexError extends Error {}

/** The environment each rex call gets: the bare minimum, nothing of the caller's. */
function rexEnv(): NodeJS.ProcessEnv {
  const user = userInfo().username;
  return {
    HOME: homedir(),
    USER: user,
    LOGNAME: user,
    SHELL: process.env.SHELL || "/bin/zsh",
    TMPDIR: process.env.TMPDIR || tmpdir(),
    LANG: process.env.LANG || "en_US.UTF-8",
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
  };
}

/** The first line of what a program said, without control characters, kept short. */
export function firstLine(text: string): string {
  const line = text.split("\n").map((l) => l.trim()).find((l) => l !== "") ?? "";
  return line.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").replace(/^Error:\s*/i, "").replace(/\.$/, "").slice(0, 200);
}

/** Run rex with these words (--autostart=false goes before any "--"). Resolves with what it printed, or rejects with a RexError. */
export function rex(command: string, args: string[]): Promise<string> {
  const at = args.indexOf("--");
  const words = at < 0 ? [...args, "--autostart=false"] : [...args.slice(0, at), "--autostart=false", ...args.slice(at)];
  return new Promise((resolve, reject) => {
    execFile(command, words, { env: rexEnv(), timeout: REX_WAIT_MS, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout);
      const e = error as NodeJS.ErrnoException & { killed?: boolean };
      if (e.code === "ENOENT" || e.code === "EACCES") return reject(new RexError("Rex's rex command can't be run"));
      if (e.killed) return reject(new RexError("Rex didn't answer in time"));
      reject(new RexError(firstLine(stderr) || firstLine(stdout) || "Rex said no"));
    });
  });
}

function json(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    throw new RexError("Rex's answer couldn't be read");
  }
}

export interface RexSession {
  id: string;
  label: string;
}

/** Rex's sessions. Rejects when Rex can't be asked (it isn't running, say). */
export async function sessions(command: string): Promise<RexSession[]> {
  const answer = json(await rex(command, ["ls", "--json"]));
  const list = Array.isArray(answer?.sessions) ? answer.sessions : [];
  return list
    .filter((s: any) => typeof s?.session_id === "string")
    .map((s: any) => ({ id: s.session_id as string, label: typeof s.label === "string" ? (s.label as string) : "" }));
}

/**
 * A tab's title as Rex takes it: one line, not too long, and never read as
 * one of rex's options (review F1): every dash and space at its start goes,
 * so it never starts with "-". Rex's parser reads a word as an option only
 * when it starts with "-".
 */
export function tabTitle(title: string): string {
  let t = title.replace(/\s+/g, " ").replace(/^[\s-]+/, "").trim();
  if (t.length > 60) t = t.slice(0, 59).replace(/\s+\S*$/, "") + "…";
  return t || "Task";
}

/**
 * Open a tab titled `title` in Rex's session for tasks (made if there is
 * none) that runs `command` in `folder`, without taking focus. Gives the
 * new pane's ID.
 *
 * The title is the one word here a task makes. `rex new` takes it as the
 * value of `--window=`, so it can't be an option whatever it holds. `rex
 * window new` takes a tab's label only as a word before "--" (its help:
 * `rex window new [-s SESSION] [LABEL] [-- COMMAND...]`), and tabTitle never
 * lets that word start with "-".
 */
export async function openTab(command: string, known: RexSession[], title: string, folder: string, run: string[]): Promise<string> {
  const tab = tabTitle(title);
  if (tab.startsWith("-")) throw new RexError("the task's title can't be given to Rex");
  const ours = known.find((s) => s.label === REX_SESSION);
  if (ours) {
    const answer = json(await rex(command, ["window", "new", "-s", ours.id, tab, "--focus=false", "--json", "-c", folder, "--", ...run]));
    const block = answer?.block_ids?.[0];
    if (typeof block !== "string") throw new RexError("Rex didn't say which pane it opened");
    return block;
  }
  const answer = json(await rex(command, ["new", REX_SESSION, `--window=${tab}`, "--json", "-c", folder, "--", ...run]));
  const block = answer?.initial_windows?.[0]?.block_ids?.[0];
  if (typeof block !== "string") throw new RexError("Rex didn't say which pane it opened");
  return block;
}

/** A pane's full ID as Rex prints it, one a line: the `block:` form openTab gets from Rex and the store keeps. */
const PANE_LINE = /^block:[A-Za-z0-9:._-]+$/;

/**
 * The ID of every pane Rex has, or null when Rex can't be asked. An answer
 * in any shape but one full pane ID a line (a heading, a second column,
 * JSON, IDs without `block:`) counts as "can't be asked" too, so a change in
 * how Rex prints its list never ends sessions that still run (review M-4).
 * An empty answer is no panes at all.
 */
export async function livePanes(command: string): Promise<Set<string> | null> {
  try {
    const out = await rex(command, ["block", "ls", "-A", "-q", "--short=false"]);
    const lines = out.split("\n").map((l) => l.trim()).filter((l) => l !== "");
    return lines.every((l) => PANE_LINE.test(l)) ? new Set(lines) : null;
  } catch {
    return null;
  }
}

/** Close a pane, if it is still there. */
export async function closePane(command: string, pane: string): Promise<void> {
  try {
    await rex(command, ["block", "close", pane]);
  } catch {
    // Gone already, or Rex can't be asked: nothing to close.
  }
}

/** Where a pane is: its session and its tab. */
export async function paneWhere(command: string, pane: string): Promise<{ session: string; tab: string | null }> {
  const answer = json(await rex(command, ["block", "inspect", pane, "--json"]));
  const session = answer?.session_id;
  if (typeof session !== "string") throw new RexError("Rex didn't say where the tab is");
  const tab = answer?.block?.window_id;
  return { session, tab: typeof tab === "string" ? tab : null };
}

/** A tab of a session, as Rex lists them: its name and where it is, counting from 1. */
export interface RexTab {
  name: string;
  position: number;
}

/**
 * Where a tab is among its session's tabs, and its name, or null when Rex
 * can't say (`rex window ls -s <session> --json`: the session's tabs in
 * order, each with its label).
 */
export async function tabOf(command: string, session: string, tab: string): Promise<RexTab | null> {
  try {
    const answer = json(await rex(command, ["window", "ls", "-s", session, "--json"]));
    const tabs: any[] = Array.isArray(answer?.windows) ? answer.windows : [];
    const at = tabs.findIndex((w) => w?.window_id === tab);
    if (at < 0) return null;
    // A tab nobody named is listed as "Window" and the end of its ID, which isn't what the tab shows: no name then.
    const label = typeof tabs[at].label === "string" ? firstLine(tabs[at].label) : "";
    const name = /^Window [0-9a-f]{6,}$/.test(label) ? "" : label;
    return { name, position: at + 1 };
  } catch {
    return null;
  }
}

/** Rex's words when its app takes no actions from outside: its Remote Control setting is off. */
const APP_TAKES_NO_ACTIONS = /not accepting actions|remote control/i;

/** How showing a pane went: the app switched to its tab, or it didn't, and why. */
export type Shown =
  | { switched: true }
  | { switched: false; appOff: boolean; why: string; session: string; tab: RexTab | null };

/**
 * Bring the pane's tab forward in Rex's app: make it the session's own tab
 * in front, then ask the app to show that session and tab. The app takes
 * the second only while its Remote Control setting is on (off as Rex comes;
 * found 2026-11-22, when Show in Rex kept the person on the last tab they were
 * in): the first still holds, and the caller brings Rex forward and says which
 * tab to click.
 */
export async function showPane(command: string, pane: string): Promise<Shown> {
  const where = await paneWhere(command, pane);
  await rex(command, ["focus", "-s", where.session, pane]);
  const select = ["do", "session.select", `session_id=${where.session}`];
  if (where.tab) select.push(`window_id=${where.tab}`);
  try {
    await rex(command, select);
    return { switched: true };
  } catch (e) {
    const why = e instanceof RexError ? e.message : "Rex said no";
    const tab = where.tab ? await tabOf(command, where.session, where.tab) : null;
    return { switched: false, appOff: APP_TAKES_NO_ACTIONS.test(why), why, session: where.session, tab };
  }
}

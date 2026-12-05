// What a session you start with Start can't do when an agent or a script
// wrote its task, not you (Batch 31). A task's notes are written to be acted
// on, so a session started on one an agent wrote (from an email, a web page,
// a nightly check) reads text nobody you trust wrote, with your permissions.
// Taking away its ways out to the web, your other sessions and claude.ai is
// the fence that doesn't depend on the agent saying no.
//
// Which tasks: decided only by what is set once or only grows, never by the
// task's own words: where it came from (store, cameFrom), and its trail
// (store, changedByRun). Yours are the tasks you made in the window, and the
// next ones of a repeating task you made there. Every other task gets the
// fence, and so does one of yours that a run nobody watched changed, or whose
// repeat line holds such a change, since the app copies the last one's words
// into the next (review B31-R2). That is the same fact the window's "A run
// nobody watched changed this task" line reads, and it stays after your edit,
// as that line does. The fence for tasks that aren't yours:
// - one an agent made, in a session you started yourself or one the app
//   started, watched or not;
// - one made at the command line. The command line is mainly for a
//   scheduler (spec, "Where your tasks live"), and the heartbeat's checks
//   add tasks there with Claude Code's mark taken out of their environment
//   (the heartbeat's clean-room-log.md, 2026-11-22), so a script's task
//   can't be told apart from one you typed in Terminal. Both get the fence.
// - one the app made that leads back to none of yours.
// A task an agent added because you asked it to is an agent's: the app
// can't tell your words in its prompt from anyone else's. Approving a task doesn't take the fence away (the call for Batch 31, in
// clean-room-log.md): approving says an agent may be started on it, not
// that you have checked every word of its notes.
//
// What it can't use: the built-in tools that reach past the Mac, the same
// list the hand-off guard takes away for that reason (guard.ts, OFF_THE_MAC):
// web search and web fetch, messages to your other sessions (which have the
// web and your connectors, and over Remote Control include ones on other
// machines and in the cloud), cloud scheduled tasks on claude.ai (which get
// your connectors), pages on claude.ai, and a shared guide.
//
// What the session still has: everything else, as a session you start on
// your own task has it. Your permission mode, your settings, its agent, the
// shell, the file tools, sub-agents, Remote Control and its own tasks
// connector. A phone push and a file sent to your devices stay: they go only
// to you, and a watched session may use them to reach you (the hand-off guard
// takes them away all the same). Not fenced here: the shell's own network (a
// `curl` still goes out), and a Monitor watch on a web socket, which goes
// with the shell's rules (Claude Code's tools reference, "Monitor tool").
//
// From Claude Code's own documentation (code.claude.com/docs, read as
// Markdown on 2026-11-27, and `claude --help` of 2.1.332):
// - "cli-reference": `--strict-mcp-config` skips "the MCP servers
//   configured in places such as `.mcp.json`, `~/.claude.json`, or a
//   plugin, and load[s] the ones you pass with `--mcp-config`". So the
//   session's own tasks connector, passed with --mcp-config, stays. The page
//   doesn't say it keeps out the claude.ai connectors (mail, calendar,
//   files) that Claude Code fetches itself, and neither does `--help`.
// - "mcp", "Disable claude.ai connectors": `disableClaudeAiConnectors` set
//   to true "in any settings scope" turns those off, "true in any settings
//   source takes precedence", and "servers passed explicitly via
//   `--mcp-config` are unaffected". So it goes in this session's
//   `--settings`. (The environment setting ENABLE_CLAUDEAI_MCP_SERVERS=false
//   does the same; one is enough.) The same page says these act only on the
//   connectors Claude Code fetches itself, which is what a terminal session
//   in Rex does; the desktop app's and cloud sessions get theirs another way,
//   and Brega starts neither.
// - "permissions": a deny rule that is a bare tool name "removes the tool
//   from Claude's context entirely", and "if a tool is denied at any level,
//   no other level can allow it", so an allow rule for WebSearch in your
//   own settings can't bring it back. "cli-reference", `--settings`: "most
//   lists merge" with your settings files, and keys left out keep their
//   values, so your permission mode and rules stay as they are.
// - "tools-reference": WebFetch and WebSearch reach the web; SendMessage and
//   ListAgents reach your other sessions, "on this machine or beyond it";
//   RemoteTrigger creates and runs cloud scheduled tasks on claude.ai;
//   Artifact publishes pages to claude.ai; ShareOnboardingGuide uploads a
//   guide and returns a share link. Several ask no permission.
// - "cli-reference" and "chrome": `--no-chrome` disables Chrome browser
//   integration for this session, so it can't drive your browser with your
//   sign-ins.

import type { Actor, By, Store, TaskId } from "../store/index.ts";
import { OFF_THE_MAC } from "./guard.ts";

/** What the session's `--settings` holds: no claude.ai connectors, and none of the tools that reach past the Mac. Nothing else, so the rest of your settings stand. */
export const FENCE_SETTINGS = {
  disableClaudeAiConnectors: true,
  permissions: { deny: [...OFF_THE_MAC] },
} as const;

/** The arguments added to `claude` for such a session. Each takes one value or none, so no list option takes the next argument. */
export function fenceArgs(): string[] {
  return ["--strict-mcp-config", "--no-chrome", "--settings", JSON.stringify(FENCE_SETTINGS)];
}

/** Whether a task that came from `cameFrom` (store, cameFrom) isn't yours: unless you made it in the window. */
export const agentWrote = (cameFrom: By): boolean => !(cameFrom.kind === "you" && cameFrom.via === "window");

/** What the store says about a task's words, the only facts that decide: where it came from (cameFrom), and whether a run nobody watched changed it or one before it in its repeat line (changedByRun). */
export interface WordsFrom {
  cameFrom: By;
  changedByRun: boolean;
  /** True when the only reason for changedByRun is a decision about the task that a run nobody watched asked (store.runTouched, B37-S6). */
  askedOnly?: boolean;
}

/** Why a task gets the fence, or null when it doesn't. */
export function fenceWhy(words: WordsFrom): FenceWhy | null {
  if (agentWrote(words.cameFrom)) return "wrote";
  if (words.changedByRun) return words.askedOnly === true ? "asked" : "changed";
  return null;
}

/** Why: an agent or a script wrote the task, a run nobody watched changed it, or only asked a decision about it. */
export type FenceWhy = "wrote" | "changed" | "asked";

const FENCE_WHY: Record<FenceWhy, string> = {
  wrote: "An agent or a script wrote this task, not the person",
  changed: "A run nobody watched changed this task, so some of its words may not be the person's",
  asked: "A run nobody watched asked a decision about this task, so that decision's words may not be the person's",
};

/** The one line the session's first message gets, so it and you both know why, and what to do instead. `ref` is the task's ("T-5"). */
export const fenceLine = (ref: string, why: FenceWhy = "wrote") =>
  `${FENCE_WHY[why]}. So this session has no web search, no web fetch, no Chrome, no connectors but the tasks one, and no tools that reach the person's other sessions or claude.ai. If the task needs them, say so on its trail and hand it back: the person can work on it with them by opening Claude Code in Rex themselves and asking for ${ref}.`;

/** What the store says about a task's words, as Start reads it. */
export function wordsFrom(store: Pick<Store, "cameFrom" | "runTouched">, actor: Actor, id: TaskId): WordsFrom {
  const touched = store.runTouched(actor, id);
  return { cameFrom: store.cameFrom(actor, id), changedByRun: touched !== null, askedOnly: touched === "asked" };
}

// How the command line says things to a person: plain words, no codes.
//
// Titles, notes and trail lines can come from agents, and
// some agents read text from outside (an email, a web page). So every such
// text goes through shown() before it is printed: control characters and
// right-to-left controls appear as codes like \x1b instead of acting on the
// terminal, and every line after its first is indented, so nothing an agent
// wrote can pass for a heading, a part or a trail line of the app's own.
// The --json output is for programs and gives the text as it is: JSON
// escapes C0 (Escape included); the store refuses DEL and C1 in new text.

import { GROUP_NAMES, inReview, isDeferred, repeatWords, timeGroup } from "../store/groups.ts";
import { agentLabel, localTime as macTime } from "../store/inputs.ts";
import type { By, Day, Moment, Status, Task, TrailEntry, TrailKind } from "../store/types.ts";

/**
 * C0 other than tab and line break, DEL, C1, and the controls that turn text
 * right to left (U+202A to U+202E, U+2066 to U+2069).
 */
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;

/** How far the lines after the first of a text are indented: past where trail lines and notes start. */
const UNDER = "    ";

/** Text as it may be printed: each control character as a visible code, each line after the first indented. */
export function shown(text: string): string {
  const visible = text.replace(CONTROL, (c) => {
    const n = c.codePointAt(0)!;
    return n < 0x100 ? `\\x${n.toString(16).padStart(2, "0")}` : `\\u${n.toString(16).padStart(4, "0")}`;
  });
  return visible.split("\n").join(`\n${UNDER}`);
}

/** Who did something, in plain words, an agent named as the window names it. */
export function whoDid(by: By): string {
  switch (by.kind) {
    case "you":
      if (by.via === "window") return "you, in the window";
      // The person's answer recorded through a session they opened (Batch 37, B37-S2).
      return by.via === "connector" ? "you, through a session" : "you, at the command line";
    case "own session":
      return by.via === "command line" ? "an agent in a session you started, at the command line" : "an agent in a session you started";
    case "started session": {
      const where = `${by.agent ? agentLabel(by.agent) : "an agent"}, in session S-${by.sessionId}`;
      return by.attended === false ? `${where} (nobody watching)` : where;
    }
    case "app":
      return "the app";
  }
}

/** A moment as the Mac's local date and time: "2026-11-12 09:03". */
export function localTime(moment: Moment): string {
  const d = new Date(moment);
  if (Number.isNaN(d.getTime())) return moment;
  return macTime(d);
}

const STATUS_WORDS: Record<Status, string> = {
  open: "open",
  in_progress: "in progress",
  done: "done",
  dropped: "dropped",
};

/** One line for a list: the ID, the title, then what matters about it. */
export function taskLine(task: Task, refWidth: number, today: Day): string {
  const facts: string[] = [];
  if (isDeferred(task, today) && task.status !== "done" && task.status !== "dropped") facts.push(`deferred until ${task.deferUntil}`);
  if (task.due) facts.push(`due ${task.due}`);
  if (task.who) facts.push(`agent ${task.who}`);
  if (task.status !== "open") facts.push(STATUS_WORDS[task.status]);
  if (task.waitingForOk) facts.push("waiting for your OK");
  const after = facts.length > 0 ? `  (${facts.join(", ")})` : "";
  return `${task.ref.padEnd(refWidth)}  ${shown(task.title)}${after}`;
}

/**
 * Lines for a list of tasks already in list order (groups.inListOrder):
 * each group's name, then its tasks, indented, with their titles lined up.
 * Done and dropped tasks come last, under "Done".
 */
export function listLines(tasks: Task[], today: Day): string[] {
  const width = Math.max(0, ...tasks.map((t) => t.ref.length));
  const lines: string[] = [];
  let heading: string | null = null;
  for (const task of tasks) {
    const group = timeGroup(task, today);
    const name = group === null ? "Done" : GROUP_NAMES[group];
    if (name !== heading) {
      if (heading !== null) lines.push("");
      lines.push(name);
      heading = name;
    }
    lines.push(`  ${taskLine(task, width, today)}`);
  }
  return lines;
}

const TRAIL_WORDS: Record<TrailKind, string> = {
  made: "made it",
  changed: "changed it",
  in_progress: "started on it",
  note: "wrote",
  done: "marked it done",
  dropped: "dropped it",
  restored: "brought it back",
  handed_off: "handed it off",
  handed_back: "handed it back",
  session_started: "started a session on it",
  session_ended: "the session ended",
  approved: "approved it",
  next: "made the next one",
};

/** One trail line: when, who, and what. */
export function trailLine(entry: TrailEntry): string {
  const what = entry.text.trim() || TRAIL_WORDS[entry.kind];
  return `${localTime(entry.at)}  ${whoDid(entry.by)}: ${shown(what)}`;
}

/** How far a task's parts are indented, past the longest label ("Suggested agent:"). */
const PART = 17;

/** Everything about a task and its trail, oldest line first. Agents are named as the window names them; --json has their own names (review B7-2). */
export function taskDetail(task: Task, trail: TrailEntry[], today: Day): string[] {
  const lines = [`${task.ref}  ${shown(task.title)}`, ""];
  const part = (label: string, value: string) => lines.push(`${(label + ":").padEnd(PART)}${value}`);
  const under = (text: string) => lines.push(`${" ".repeat(PART)}${text}`);
  const finished = task.finishedAt ? `, ${localTime(task.finishedAt)}` : "";
  part("Status", STATUS_WORDS[task.status] + finished + (task.finishedBy ? ` by ${whoDid(task.finishedBy)}` : ""));
  if (inReview(task, today)) under("In Review: an agent finished it, and you haven't said you've looked.");
  if (task.waitingForOk) under("Waiting for your OK. No agent can start on it until you approve it in the window.");
  const hidden = isDeferred(task, today) && task.status !== "done" && task.status !== "dropped";
  part("Defer until", task.deferUntil === null ? "not set" : hidden ? `${task.deferUntil} (hidden until then)` : task.deferUntil);
  part("Due", task.due ?? "not set");
  part("Repeat", task.repeat === null ? "no" : repeatWords(task.repeat));
  part("Who", task.who === null ? "you" : agentLabel(task.who));
  part("Suggested agent", task.suggestedAgent === null ? "none" : agentLabel(task.suggestedAgent));
  if (task.handoffAt) part("Hand-off", `${task.who === null ? "an agent" : agentLabel(task.who)} starts on it from ${localTime(task.handoffAt)}`);
  part("Made", `${localTime(task.createdAt)} by ${whoDid(task.origin)}`);
  lines.push("", "Notes:");
  // Indented past the trail's lines, so no line of the notes can pass for one.
  lines.push(task.notes.trim() ? `${UNDER}${shown(task.notes)}` : `${UNDER}none`);
  lines.push("", "Trail:");
  lines.push(...(trail.length > 0 ? trail.map((e) => `  ${trailLine(e)}`) : ["  nothing yet"]));
  return lines;
}

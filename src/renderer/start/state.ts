// Where an open task stands, in one line (or one box) right under its row of
// actions (Batch 10, F-9): the row is always first, at the same height for
// every task, and this comes next, before the title. Plain functions with no
// page, so the tests read them directly; index.ts draws them.
//
// One state at a time, the first that holds:
// - done or dropped: the day ("Done today", F-24), and its session if it is
//   still open in Rex;
// - waiting for the person's OK: said once, calmly (F-17). Approve stays in its box
//   under the whole title and notes (security review, W-1 and W-2);
// - an agent's session working on it: "In progress with Writer";
// - an agent handed it back: who, and its reason, set apart as its own words
//   (F-11). This agrees with Who (You) even while that agent's session is
//   still open in Rex (F-13, the newcomer's N-6);
// - its session is still open, though it is no longer in progress;
// - its last session stopped before it was done (F-11), or never got going
//   (no pane, or a pane whose program never ran: M-26);
// - handed to an agent for later: "Trainer starts it tomorrow", the day only,
//   never the time (F-23; Batch 7, R-5). When nothing on this Mac runs
//   `tasks start-handoffs` on a schedule, it says nothing will start it, and
//   what would (Batch 14, M-7).
// A task with an agent under Who and no hand-off has no line here: that line
// sits by Who (F-12, src/renderer/edit/fields.ts).
import { NEVER_RAN } from "../../launch/never-ran.ts";
import { COMMAND } from "../../name.ts";
import type { Day, SessionRecord } from "../../store/types.ts";
import type { Detail } from "../../window/contract.ts";
import { agentName, byName, dayOfMoment, dayWords } from "../lists/words.ts";
import { splitLine } from "../trail/words.ts";

export type State =
  | { kind: "finished"; done: boolean; day: Day; open: string | null }
  | { kind: "waiting" }
  | { kind: "in-progress"; who: string }
  | { kind: "handed-back"; who: string; agent: string | null; reason: string; open: boolean }
  | { kind: "session-open"; who: string }
  | { kind: "stopped"; who: string; agent: string; last: string | null }
  | { kind: "not-started"; who: string }
  | { kind: "handoff"; who: string; when: string }
  | { kind: "handoff-none"; who: string };

/** Names match whatever their capitals (Batch 7, R-2). */
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** An agent as the window names it: its label on this Mac, else its name made readable. */
const labelIn = (d: Detail, name: string) => d.agents.find((a) => same(a.name, name))?.label ?? agentName(name);

/** A day in the middle of a sentence: "today", "tomorrow", "Monday", "Nov 20". */
const inSentence = (words: string) => words.replace(/^(Today|Tomorrow|Yesterday)$/, (w) => w.toLowerCase());

/** The trail's kinds that say who has a task and what happens to it next: the latest of them is the news. */
const TURNS = new Set(["handed_back", "handed_off", "session_started", "in_progress", "done", "dropped", "restored"]);

/** The line that handed it back, when that is still the news: it is the person's, open, and nothing since gave it to anyone. */
function handedBack(d: Detail) {
  if (d.task.status !== "open" || d.task.who !== null) return null;
  const last = d.trail.findLast((line) => TURNS.has(line.kind));
  return last?.kind === "handed_back" ? last : null;
}

/**
 * Whether a session never got going: no pane was noted (Rex never opened
 * its tab), or the app ended it because the program in its tab never ran.
 * Its pane is noted as soon as Rex opens it (M-26), so a pane alone doesn't
 * mean it ran.
 */
function neverRan(d: Detail, session: SessionRecord): boolean {
  if (session.place === null) return true;
  const ended = `Session ${session.ref} (`;
  return d.trail.some((line) => line.kind === "session_ended" && line.by.kind === "app" && line.text.startsWith(ended) && line.text.includes(`(${NEVER_RAN} `));
}

/** Where the task stands, or null when there is nothing to say. */
export function stateOf(d: Detail, now: Date): State | null {
  const t = d.task;
  // A session still open in Rex on a task no longer in progress (done, or handed back): Show in Rex is in the row.
  const open = d.running !== null && t.status !== "in_progress" ? labelIn(d, d.running.agent) : null;
  if (t.status === "done" || t.status === "dropped") {
    return { kind: "finished", done: t.status === "done", day: dayOfMoment(t.finishedAt ?? t.updatedAt), open };
  }
  if (t.waitingForOk) return { kind: "waiting" };
  if (d.running !== null && open === null) return { kind: "in-progress", who: labelIn(d, d.running.agent) };
  const back = handedBack(d);
  if (back !== null) {
    const agent = back.by.agent;
    return { kind: "handed-back", who: agent === null ? byName(back.by) : labelIn(d, agent), agent, reason: splitLine(back).own ?? "", open: open !== null };
  }
  if (open !== null) return { kind: "session-open", who: open };
  if (d.stopped !== null) {
    const { session, lastLine } = d.stopped;
    const who = labelIn(d, session.agent);
    return neverRan(d, session) ? { kind: "not-started", who } : { kind: "stopped", who, agent: session.agent, last: lastLine?.text ?? null };
  }
  // Handed to an agent this Mac has, for later. One it lacks can't start: greyed Start says so (Batch 13, L-4).
  if (t.handoffAt !== null && t.who !== null && d.agents.some((a) => same(a.name, t.who!))) {
    // Nothing here runs the hand-offs: it would wait for good (Batch 14, M-7).
    if (d.handoffsStart === false) return { kind: "handoff-none", who: labelIn(d, t.who) };
    const then = new Date(t.handoffAt);
    const when = then <= now ? "as soon as it can" : inSentence(dayWords(dayOfMoment(t.handoffAt), dayOfMoment(now.toISOString())));
    return { kind: "handoff", who: labelIn(d, t.who), when };
  }
  return null;
}

export const inProgressWords = (who: string) => `In progress with ${who}`;
export const WAITING = "Waiting for your OK";
export const WAITING_WHY = "No agent can start on it until you approve it below.";
export const STILL_OPEN = "Its session is still open.";
export const NO_NOTE = "It left no note on the trail.";
export const LAST_NOTE = "Its last note:";
/** Under a hand-off nothing on this Mac will start: what would, and where to read how. */
export const HANDOFF_HOW = `Hand-offs start when something runs ${COMMAND} start-handoffs on a schedule. Help says how.`;

/**
 * The state's words, in the order the pane shows them: its line, then any
 * line under it. Words an agent wrote (a hand-back's reason, its last note)
 * are their own line, which the pane sets apart as a quote (W-5).
 */
export function stateWords(s: State, today: Day): string[] {
  switch (s.kind) {
    case "finished": {
      const line = `${s.done ? "Done" : "Dropped"} ${inSentence(dayWords(s.day, today))}`;
      return [s.open === null ? line : `${line}. ${s.open}'s session is still open.`];
    }
    case "waiting":
      return [WAITING, WAITING_WHY];
    case "in-progress":
      return [inProgressWords(s.who)];
    case "handed-back":
      return [`${s.who} handed it back:`, s.reason, ...(s.open ? [STILL_OPEN] : [])];
    case "session-open":
      return [`${s.who}'s session is still open.`];
    case "stopped":
      return [`${s.who} stopped before it was done.`, ...(s.last === null ? [NO_NOTE] : [LAST_NOTE, s.last])];
    case "not-started":
      return [`${s.who} didn't start. The trail says why.`];
    case "handoff":
      return [`${s.who} starts it ${s.when}`];
    case "handoff-none":
      return [`Handed to ${s.who}, but nothing on this Mac will start it.`, HANDOFF_HOW];
  }
}

/** Whether Start is offered: on a task the person has, open or handed to an agent, with no session open on it. */
export const startable = (d: Detail) => d.running === null && !d.task.waitingForOk && (d.task.status === "open" || d.task.status === "in_progress");

/** Whether the agent is on this Mac, whatever its capitals. */
export const agentHere = (d: Detail, agent: string) => d.agents.some((a) => same(a.name, agent));

/**
 * Why Start is greyed for `agent`, the agent it names, in one plain line, or
 * null when it can be used. The first that applies: this Mac lacks Claude
 * Code or Rex, each one missing named with where to get it (Batch 14, M-6);
 * then the agent isn't on this Mac (Batch 13, L-4: a name kept before
 * Batch 7, or a task from a Mac with other agents). The line shows where a failed Start's would, and the
 * list beside Start still offers the agents that are here.
 */
export function startOffWords(d: Detail, agent: string): string | null {
  if (d.startNeeds) return d.startNeeds;
  if (agentHere(d, agent)) return null;
  return `${agentName(agent)} isn't an agent on this Mac. Pick another beside Start.`;
}

/** Rex not running, for Start and Show in Rex alike: one wording, with the step to take (Batch 25, F-12). */
export const REX_NOT_RUNNING = "Rex isn't running. Open Rex and try again.";

/** Words in brackets at the very end, with any brackets inside them: what Rex or the Mac said in its own words. */
const OWN_WORDS_AT_END = /\s*\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)$/;

/**
 * A Start that didn't work, as one plain line (F-16): the agent, and what
 * went wrong, without the task's number or what Rex said in its own words
 * ("Writer didn't start: Rex couldn't open a tab for it. Try again."). The
 * trail keeps the whole of it. `who` is the agent the button named.
 */
export function failedStartWords(who: string, message: string): string {
  // The task as the launcher names it (T-5), or as the main process names it for the window (its title in quotes, F-7).
  const notStarted = /^(.+?) wasn't started on (?:T-\d+|".*?"|that task): ([\s\S]+)\.$/.exec(message);
  if (notStarted) {
    const reason = notStarted[2]!.replace(OWN_WORDS_AT_END, "");
    // Rex, or a tab that was slow to start: worth another try. A missing agent or Claude Code isn't.
    const again = /^(Rex|its session)\b/.test(reason) ? " Try again." : "";
    return `${notStarted[1]} didn't start: ${reason}.${again}`;
  }
  // Rex not running: one wording, as Show in Rex says it (Batch 25, F-12).
  if (/^Rex can't be reached\b/.test(message)) return `${who} didn't start: ${REX_NOT_RUNNING}`;
  return message;
}

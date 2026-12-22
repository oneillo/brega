// Who may do what to which task. One place, used by the store for every
// call, so the window, the command line and the connector all keep the same
// rules and none of them can forget one.

import { decisionRef, type Actor, type By, type Decision, type Task } from "./types.ts";

export type Action =
  | "read"
  | "change"
  | "start_work"
  | "add_trail_line"
  | "finish"
  | "drop"
  | "restore"
  | "hand_off"
  | "hand_back"
  | "start_session"
  | "approve"
  | "mark_looked"
  | "move";

/** What only you may do, whatever the task: approving and saying you have looked (in the window), and arranging the order. */
export const ONLY_YOU: readonly Action[] = ["approve", "mark_looked", "move"];

/** The record of an actor, as it goes on the trail and in a task's origin. */
export function byOf(actor: Actor): By {
  switch (actor.kind) {
    case "you":
      return { kind: "you", via: actor.via, sessionId: null, agent: null, attended: null };
    case "own session":
      return { kind: "own session", via: actor.via, sessionId: null, agent: null, attended: actor.marked === true ? false : null };
    case "started session":
      return {
        kind: "started session",
        via: actor.via,
        sessionId: actor.session.id,
        agent: actor.session.agent,
        attended: actor.session.attended,
      };
    case "app":
      return { kind: "app", via: null, sessionId: null, agent: null, attended: null };
  }
}

/** Whether this actor is a session the app started that nobody was watching. */
export const unwatched = (actor: Actor) => actor.kind === "started session" && !actor.session.attended;

/**
 * Whether a task this actor makes waits for your OK: only one made by
 * a session that ran with nobody watching (spec, Safety rule 1).
 */
export function makesWaitingTasks(actor: Actor): boolean {
  return unwatched(actor);
}

/**
 * Whether finishing or dropping a task as this actor puts it in front of
 * you, in Review under "Finished by agents": an agent did it, in a
 * session you started yourself or one the app started.
 */
export function marksForReview(actor: Actor): boolean {
  return actor.kind === "own session" || actor.kind === "started session";
}

/** Null if this actor may say you have looked at what agents finished (only you, in the window), or why not. */
export function lookingRefusal(actor: Actor): string | null {
  if (actor.kind === "you" && actor.via === "window") return null;
  return "Only you can say you have looked at what an agent finished, in the window.";
}

/** Whether a session started by this actor counts as one you are watching: only Start in the window. */
export function startsAttended(actor: Actor): boolean {
  return actor.kind === "you" && actor.via === "window";
}

/**
 * Whether a started session may see this task at all: the one it was started
 * for, and the ones it added until you approve them. (Only a task made
 * with nobody watching is ever approved. Once you have, what you approved is
 * what runs: the session that made it can't change it after.)
 */
export function inScope(actor: Actor, task: Task): boolean {
  if (actor.kind !== "started session") return true;
  return task.id === actor.session.taskId || (task.origin.sessionId === actor.session.id && task.approvedAt === null);
}

/**
 * Null if the actor may do this to the task, or why not, in plain words.
 * Only who may act is decided here. Whether the act makes sense (finishing
 * a task that is already done, say) is the store's to check.
 *
 * The rules:
 * 1. Only you, in the window, approve, and say you have looked at what
 *    an agent finished. Only you arrange the order of your tasks (the
 *    window, and the command line for you).
 * 2. A started session sees and acts on only the task it was started for
 *    and the tasks it added, and those only until you approve them.
 *    Everyone else sees every task.
 * 3. A task waiting for your OK: nobody hands it off or starts a
 *    session on it, you included, until you approve it. Agents may only
 *    read it. You may change, finish or drop it (dropping is how you
 *    dismiss it).
 * 4. A session nobody was watching hands no task to an agent, not even the
 *    one it was started for: no hand-off, no session started. Text from
 *    outside (an email it read, say) could otherwise reach another agent
 *    without you seeing it. It may still change its task, add trail
 *    lines, finish, drop, or hand it back to you.
 * 5. Otherwise anyone who can see a task may act on it.
 */
export function refusal(actor: Actor, action: Action, task: Task): string | null {
  if (action === "approve") {
    if (actor.kind === "you" && actor.via === "window") return null;
    return "Only you can approve a task, in the window.";
  }
  if (action === "mark_looked") return lookingRefusal(actor);
  if (action === "move") {
    if (actor.kind === "you") return null;
    return "Only you arrange the order of your tasks.";
  }
  if (!inScope(actor, task)) {
    if (actor.kind === "started session" && task.origin.sessionId === actor.session.id) {
      return `You approved ${task.ref}, so the session that made it can't work on it any more.`;
    }
    const own = actor.kind === "started session" ? `T-${actor.session.taskId}` : "its own task";
    return `This session was started for ${own}. It can only work on that task and the tasks it added.`;
  }
  if (task.waitingForOk && action !== "read") {
    if (action === "hand_off" || action === "start_session") {
      return `${task.ref} is waiting for your OK. Approve it in the window before an agent starts on it.`;
    }
    if (actor.kind !== "you") {
      return `${task.ref} is waiting for your OK. Until you approve it in the window, agents can only read it.`;
    }
  }
  if (unwatched(actor) && (action === "hand_off" || action === "start_session")) {
    return "A session nobody was watching can't hand tasks to other agents. Hand it back with the reason instead.";
  }
  return null;
}

// Decisions (Batch 36; spec, "Decisions"). Who may do what is the table at the
// end of review/decisions-plan.md:
//
//                         Ask   List and read     Replace   Confirm, withdraw, close
//   The window            no    yes               no        no      (answers: decide.ts)
//   The person's own      3     all               its own   any
//   With the mark         3     by name           its own   any, by name
//   Start, watched        3     own and task's    its own   its own
//   A hand-off            1     own and task's    its own   its own
//   The command line      no    no                no        no
//
// "Its own" is the session that asked, worked out as for reminders
// (sessionKeyOf in reminders.ts): a started session's record, or the key the
// connector process that serves a session the person started made for itself.
// The person's own, with no mark, may also record the person's answer to one
// another session asked (answer-session.ts, Batch 37).
// The mark is NOBODY_WATCHING_ENV on the connector. None of it comes from the
// agent.

/**
 * What an agent may do with a decision. Answering isn't here: the person does,
 * in the window (decide.ts), or through a session they opened (answer-session.ts).
 */
export type DecisionAct = "ask" | "list_all" | "read" | "replace" | "confirm" | "withdraw" | "close";

/** Who is calling about decisions, as the connector worked it out. */
export interface DecisionCaller {
  actor: Actor;
  /** "The same session": sessionKeyOf. */
  key: string;
  /** Whatever started the session marked it as one nobody watches. */
  marked: boolean;
}

/** The parts of a decision these rules look at. */
export type DecisionSeen = Pick<Decision, "id" | "askerKey" | "taskId" | "nameKey">;

/** The one refusal for anyone but an agent's session reached through the connector. */
export const DECISIONS_AGENTS_ONLY = "Only an agent's session, through the tasks connector, asks, reads, changes or closes decisions. The person answers them in the window.";

/** Whether this is an agent's session reached through the connector: the only caller of the agents' doors. */
export const decisionAgent = (actor: Actor) => (actor.kind === "own session" || actor.kind === "started session") && actor.via === "connector";

/** Whether this caller sees every decision, and the names in use: a session the person started themselves, with no mark. */
export const seesAllDecisions = (c: DecisionCaller) => c.actor.kind === "own session" && !c.marked;

/** Whether nobody watches this caller: a run Brega started that nobody watches, or a session with the mark. */
export const decisionUnwatched = (c: DecisionCaller) => c.marked || unwatched(c.actor);

/**
 * Whether the caller can see this decision at all: its own; for a session
 * Brega started, its task's too; for a session the person started, every one,
 * or with the mark, those of the name the call gave (`named`, a name key).
 */
export function decisionInScope(c: DecisionCaller, d: DecisionSeen, named: string | null): boolean {
  if (d.askerKey === c.key) return true;
  if (c.actor.kind === "started session") return d.taskId !== null && d.taskId === c.actor.session.taskId;
  if (seesAllDecisions(c)) return true;
  return named !== null && named === d.nameKey;
}

/** Why not, and whether to say the decision isn't there at all (the caller can't see it). */
export interface DecisionRefusal {
  code: "not_found" | "not_allowed";
  why: string;
}

/** The words for a decision the caller can't see, the same whether it exists or not. */
export const unseenDecision = (id: number) => `There is no decision ${decisionRef(id)} this session can see.`;

/**
 * Null if the caller may do this, or why not, in plain words. Only who may
 * act is decided here: whether the act makes sense (replacing an answered
 * decision, say) and the caps are decisions.ts's.
 */
export function decisionRefusal(c: DecisionCaller, act: DecisionAct, d: DecisionSeen | null, named: string | null = null): DecisionRefusal | null {
  if (!decisionAgent(c.actor)) return { code: "not_allowed", why: DECISIONS_AGENTS_ONLY };
  if (act === "ask") return null;
  if (act === "list_all") {
    if (c.marked && c.actor.kind === "own session") {
      return { code: "not_allowed", why: "This session was started with nobody watching, so it lists decisions by what they are for: give for." };
    }
    return null;
  }
  if (d === null) return { code: "not_found", why: "There is no such decision." };
  if (!decisionInScope(c, d, named)) return { code: "not_found", why: unseenDecision(d.id) };
  if (act === "read") return null;
  if (d.askerKey === c.key) return null;
  if (act === "replace") {
    return { code: "not_allowed", why: `Only the session that asked ${decisionRef(d.id)} can replace its words, while it runs. Confirm it or withdraw it instead.` };
  }
  if (c.actor.kind === "started session") {
    return { code: "not_allowed", why: `This session was started for one task, so it can only confirm, withdraw or close the decisions it asked. ${decisionRef(d.id)} isn't one.` };
  }
  return null;
}

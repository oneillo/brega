// What the main process tells the window, in the window's words (Batch 10,
// F-7): a task by its title, never its number, and an agent by its label.
//
// The store and the launcher write their refusals for agents and the command
// line, who know tasks as T-5 and sessions as S-3. Before one of those goes
// to the window, forWindow puts the task's title in place of its number and
// takes the session's number out. Only refusals go through it: the window's
// own words (Started, Cleared, Approved) are written with titles already, and
// a title may itself hold something like "T-5".
import { agentLabel } from "../launch/agents.ts";
import type { Store, TaskId } from "../store/index.ts";
import { FILE_STAYED_BUSY, named } from "../window/words.ts";
import { YOU } from "./you.ts";

/** A task's name in a notice, or "that task" when it can't be read. */
function nameOf(store: Store, id: TaskId): string {
  try {
    return named(store.getTask(YOU, id).title);
  } catch {
    return "that task";
  }
}

/** A refusal written for agents, in the window's words. A file that stayed busy gets the window's own words for it (F-37). */
export function forWindow(store: Store, text: string, code?: string): string {
  if (code === "busy") return FILE_STAYED_BUSY;
  return text
    .replace(/,? in session S-\d+/g, "")
    .replace(/\(session S-\d+\)/g, "")
    .replace(/\bSession S-\d+\b/g, "Its session")
    .replace(/\bT-(\d+)\b/g, (_ref, n: string) => nameOf(store, Number(n)));
}

/** Start worked: which agent, on what, and where the task went when it was the person's. */
export function startedWords(label: string, title: string, wasMine: boolean): string {
  return `Started ${label} on ${named(title)} in Rex.${wasMine ? " It is now under Agents." : ""}`;
}

/** Start was refused because an agent's session already works on the task. */
export function runningWords(store: Store, id: TaskId): string {
  const [session] = store.sessions(YOU, { taskId: id, limit: 1 });
  const who = session && session.endedAt === null ? agentLabel(session.agent) : "An agent";
  return `${who} is already working on ${nameOf(store, id)}.`;
}

// What an agent did, under the title of a task it finished or dropped
// (Batch 10, F-10): who and when, then its note whole, the one it left on
// finishing or else its last one (finishingWords, as Review's row says it).
// The trail keeps it too, at the bottom; here it is where the person looks first.
//
// It is an agent's words: put in as text, set apart as a quote in the
// agent's colour, and a link in it stays plain text. Links work only in the
// notes, which the person can read whole first (security review; Batch 9, item 8).
import type { Detail } from "../../window/contract.ts";
import { make } from "../edit/dom.ts";
import { agentColour, byName, fullTime } from "../lists/words.ts";
import { finishingWords, pastInSentence } from "./words.ts";

/** The words over the note: "Writer finished it today, 9:30 AM", "An agent dropped it Nov 9, 7:55 PM". */
export function finishedByWords(d: Detail, now: Date): string | null {
  const { task } = d;
  const by = task.finishedBy;
  if ((task.status !== "done" && task.status !== "dropped") || task.finishedAt === null || by === null) return null;
  if (by.kind !== "started session" && by.kind !== "own session") return null;
  const when = pastInSentence(task.finishedAt, now);
  return `${byName(by)} ${task.status === "done" ? "finished" : "dropped"} it ${when}`;
}

/** What draws it, and the drawing: null when no agent finished or dropped the task. */
export function finishedBy(d: Detail, now: Date): HTMLElement | null {
  const head = finishedByWords(d, now);
  if (head === null) return null;
  const box = make("div", "finished-by");
  const line = make("p", "finished-by-line", head);
  line.title = fullTime(d.task.finishedAt!);
  const note = finishingWords(d.trail);
  box.append(line);
  if (note === null) {
    box.append(make("p", "finished-by-none", "It left no note."));
  } else {
    const said = make("blockquote", "finished-by-said", note);
    // A session Brega didn't start: no agent's colour, as on its chip (review, R-3).
    const by = d.task.finishedBy!;
    if (by.kind !== "own session") said.dataset.colour = agentColour(by.agent ?? byName(by));
    box.append(said);
  }
  return box;
}

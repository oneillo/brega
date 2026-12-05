// What agents did and are doing, added to the rows the lists draw: the lists
// (src/renderer/lists/) call drawAgentParts right after drawing them. The
// look is in agents.css.
//
// - Review, "Finished by agents" (spec, "Review"): each row says what the
//   agent did on one line, cut short (its tooltip and the task's trail have
//   all of it), with "Looks good" (you have looked: it leaves Review and
//   stays in Done) and "Reopen" (it goes back on your list: open, and yours,
//   with the agent that had it as its suggested agent). "Clear all", beside
//   the group's name when there is more than one, clears the lot without
//   asking anything: a notice says how many, and that they are still in Done.
//   Looks good and Clear all go through window.tasks.review(), the window's
//   own door; Clear all sends the rows it was drawn with, and clears only
//   those (make-better M-11). Both go through editing, so Command-Z puts
//   them back in Review (Batch 10, F-2). Reopen is two changes (bring it back, then
//   make it yours), made through editing as one step, so Command-Z takes it
//   back: done again, as you, and not back in Review (make-better M-9).
//   The open task has the same two, in its row of actions (reviewActions,
//   Batch 25, F-2).
// - Tasks (spec: the Agents side shows "what they are doing now"): a row an
//   agent's session is working on now has a dot in the agent's name, where
//   it would say "In progress" (Batch 10, F-20: the words took the title's
//   room), with which agent and since when on the name's tooltip, and "Show
//   in Rex" when the session has a pane to go to. Who has each task is the
//   name the lists already put on the row.
//
// The buttons are the row's own: a click, Return or Space on one does its
// job and doesn't open the task. Everything an agent wrote is put in the page
// as text (textContent), never as HTML.
import type { By, Change, ChangeResult, Detail, Group, ReviewAction, Row, SessionRecord } from "../../window/contract.ts";
import { named } from "../../window/words.ts";
import { make } from "../edit/dom.ts";
import { installedEdits } from "../edit/edits.ts";
import { agentColour, agentName, byName, forTask, OWN_SESSION_WORDS } from "../lists/words.ts";
import { pastInSentence } from "../trail/words.ts";
import type { Shell } from "../shell/shell.ts";

/** What a finished row says when the agent said nothing about what it did. */
export const NO_NOTE = "Left no note.";
/** What the dot in the agent's name means, on a row an agent's session is working on now: its name for VoiceOver. */
export const WORKING_NOW = "Working now";

/**
 * "Your session" on a row (Batch 26, B-19): work from a session Brega didn't
 * start. No agent's colour, since Brega doesn't know which agent it was:
 * its own edge instead (agents.css). What it means is on its tooltip, which
 * VoiceOver reads after its words. Not an image named by it: every such row
 * would then have one of the same name (the row's own name says "by your
 * session").
 */
export function ownSessionChip(by: By): HTMLElement {
  const chip = make("span", "row-who own-session", byName(by));
  chip.title = OWN_SESSION_WORDS;
  return chip;
}

/** What an own button pressed now is doing, until it is done: for a key that presses it to wait on (src/renderer/keys/). */
const doing = new WeakMap<HTMLButtonElement, Promise<void>>();

/** What `button` is doing, if it is still on its way. */
export const stillDoing = (button: HTMLButtonElement): Promise<void> | undefined => doing.get(button);

/** A button on a row or a group's name: it does its own job, and never opens the row or reaches the list's keys. Review's waiting rows use it too (src/renderer/waiting/). */
export function ownButton(label: string, className: string, focusKey: string, act: () => Promise<void>): HTMLButtonElement {
  const button = make("button", className, label);
  button.type = "button";
  button.dataset.focusKey = focusKey;
  let working = false;
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    // Once: the list is drawn again when it is done. Marked, not disabled: the
    // page takes the keys from a disabled button, and the redraw would then
    // have nothing to pass them on from.
    if (working) return;
    working = true;
    button.setAttribute("aria-disabled", "true");
    const done = act().finally(() => {
      working = false;
      button.removeAttribute("aria-disabled");
      doing.delete(button);
    });
    doing.set(button, done);
    void done.catch(() => undefined);
  });
  button.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") event.stopPropagation();
  });
  return button;
}

/** "Writer is working on it now, since today, 9:14 AM." No session number: the window shows none (Batch 10). */
export function workingWords(session: SessionRecord, now: Date): string {
  const watched = session.attended ? "" : ", with nobody watching";
  const since = pastInSentence(session.startedAt, now);
  return `${agentName(session.agent)} is working on it now${watched}, since ${since}.`;
}

// Review --------------------------------------------------------------------------

async function review(shell: Shell, action: Extract<ReviewAction, { op: "looks-good" | "clear-all" }>, row?: Row): Promise<void> {
  const edits = installedEdits();
  if (edits) return void (await edits.review(action, row));
  const result = await shell.api.review(action);
  if (result.message) shell.say(result.message, result.ok ? "worked" : "failed");
  await shell.reload();
}

/** Back on your list: open again, and yours. The agent that had it stays suggested, so Start offers it first. */
async function reopen(shell: Shell, row: Row): Promise<void> {
  const changes: Change[] = [{ op: "restore", id: row.id }];
  if (row.who !== null) {
    changes.push({ op: "update", id: row.id, changes: row.suggestedAgent === null ? { who: null, suggestedAgent: row.who } : { who: null } });
  }
  const edits = installedEdits();
  let result: ChangeResult | null = null;
  if (edits) result = await edits.run(`reopening ${named(row.title)}`, changes);
  else for (const change of changes) if (!(result = await shell.change(change)).ok) break;
  if (result?.ok) shell.say(`Reopened ${named(row.title)}. It is back on your list.`);
}

function finishedRow(shell: Shell, li: HTMLElement, row: Row): void {
  li.classList.add("finished-row");
  const summary = row.summary ?? null;
  const said = make("p", "row-said", summary ?? NO_NOTE);
  if (summary === null) said.classList.add("none");
  else said.title = summary;
  // What the agent said is the row's description, read after its name (G-6).
  said.id = `row-said-${row.id}`;
  li.setAttribute("aria-describedby", said.id);
  const actions = make("div", "row-actions");
  const looksGood = ownButton("Looks good", "row-looks-good", `looks-good:${row.id}`, () => review(shell, { op: "looks-good", id: row.id }, row));
  const again = ownButton("Reopen", "row-reopen link-button", `reopen:${row.id}`, () => reopen(shell, row));
  // Each says which task it is for: every finished row has a pair (G-6).
  looksGood.setAttribute("aria-label", forTask("Looks good", row.title));
  again.setAttribute("aria-label", forTask("Reopen", row.title));
  actions.append(looksGood, again);
  li.append(said, actions);
}

/** Task `id`'s row in Review's "Finished by agents", as the list shows it now, or null. */
const rowInReview = (shell: Shell, id: number): Row | null => shell.state.view?.groups.find((g) => g.key === "finished")?.rows.find((r) => r.id === id) ?? null;

/** Whether task `id` shows in Review's "Finished by agents" now: what decides reviewActions, for the row of actions' redraw. */
export const inFinishedReview = (shell: Shell, id: number): boolean => rowInReview(shell, id) !== null;

/**
 * The open task's Looks good and Reopen, in its row of actions in place of
 * Bring back, while it is in Review's "Finished by agents" (Batch 25, F-2):
 * the same words as its row's, doing exactly what they do, so he reads what
 * the agent did and clears it in one place. Null anywhere else (the Done
 * tab keeps Bring back). The row the list drew is what both act on.
 */
export function reviewActions(shell: Shell, d: Detail): HTMLButtonElement[] | null {
  const row = rowInReview(shell, d.task.id);
  if (row === null) return null;
  return [
    ownButton("Looks good", "review-looks-good", "looks-good", () => review(shell, { op: "looks-good", id: row.id }, row)),
    ownButton("Reopen", "review-reopen", "reopen", () => reopen(shell, row)),
  ];
}

function clearAll(shell: Shell, section: HTMLElement, group: Group): void {
  if (group.rows.length < 2) return;
  const ids = group.rows.map((row) => row.id);
  section.querySelector(".group-name")?.append(ownButton("Clear all", "review-clear-all link-button", "clear-all", () => review(shell, { op: "clear-all", ids })));
}

// Tasks -----------------------------------------------------------------------------

function workingRow(shell: Shell, li: HTMLElement, session: SessionRecord, now: Date, title: string): void {
  const meta = li.querySelector<HTMLElement>(".row-meta");
  if (!meta) return;
  // No "In progress": the dot in the name says more, in less room.
  meta.querySelector(".row-tag")?.remove();
  let who = meta.querySelector<HTMLElement>(".row-who");
  if (!who) {
    who = make("span", "row-who", agentName(session.agent));
    who.dataset.colour = agentColour(session.agent);
    meta.prepend(who);
  }
  const dot = make("span", "row-running");
  dot.setAttribute("role", "img");
  dot.setAttribute("aria-label", WORKING_NOW);
  who.prepend(dot);
  who.classList.add("running");
  who.title = workingWords(session, now);
  if (session.place === null) return;
  const rex = ownButton("Show in Rex", "row-rex link-button", `rex:${li.dataset.taskId}`, async () => {
    const result = await shell.api.showInRex(session.id);
    if (result.message) shell.say(result.message, result.ok ? "worked" : "failed");
  });
  // Which task's agent it shows: the open task has a Show in Rex of its own (G-6).
  rex.setAttribute("aria-label", forTask("Show in Rex", title));
  meta.append(rex);
}

/** Add what agents did and are doing to the rows just drawn in `root` (#view). */
export function drawAgentParts(shell: Shell, root: HTMLElement): void {
  const view = shell.state.view;
  if (!view) return;
  const now = new Date();
  for (const group of view.groups) {
    const section = root.querySelector<HTMLElement>(`section.group[data-group="${group.key}"]`);
    if (!section) continue;
    if (group.key === "finished") clearAll(shell, section, group);
    const rows = new Map(group.rows.map((row) => [row.id, row] as const));
    for (const li of section.querySelectorAll<HTMLElement>(".row[data-task-id]")) {
      const row = rows.get(Number(li.dataset.taskId));
      if (!row) continue;
      if (group.key === "finished") finishedRow(shell, li, row);
      else if (row.running !== null && (row.status === "open" || row.status === "in_progress")) workingRow(shell, li, row.running, now, row.title);
    }
  }
}

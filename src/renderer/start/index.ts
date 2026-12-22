// The top of the open task (#detail-start; spec, "One click"): one row with
// every action on it, then a line about where it stands (Batch 10, F-9:
// the row is always first, at the same height for every task, so Mark done
// and Drop never move when another task opens). Then the title
// (src/renderer/edit/). The row, in this order (Batch 9: the big options
// for a task together in the top row):
// - Start with agent, drawn as one button in two joined parts: "Start with
//   Writer", and a chevron that opens the list to pick another agent. Both
//   follow the task: the agent it is handed to, else its suggested agent,
//   else the agent whose session last stopped on it before it was done, if
//   this Mac has it (Batch 15), else the agent its words match, else Claude.
//   A pick is kept on the task:
//   on a task handed to an agent, as who it is handed to now (a hand-off
//   waiting for the old one is called off); on any other task, as its
//   suggested agent. The button names a pick at once, and the task again
//   once the pick is kept (review B7-1);
// - "Show in Rex", in its place while an agent's session is open on it;
// - Mark done; or Bring back, on a done or dropped task;
// - Drop, last and set apart at the row's far end, so a slip for Mark done
//   can't land on it. Its tooltip says it goes to Done and can be brought
//   back: nothing is ever deleted.
// Mark done and Drop are kept together: in a narrow pane the row wraps
// before them, so they go to the second line as a pair, Drop still at its
// far end (F-27). Nothing is cut or hidden. Approve is not here: it stays
// under the task's whole title and notes (security review, W-1 and W-2;
// src/renderer/waiting/).
// Under the row, in this order:
// - where the task stands (state.ts, which says which state shows when):
//   done or dropped and when, waiting for your OK, in progress with an
//   agent, handed back with its reason, stopped before it was done, handed
//   to an agent for later, or nothing on this Mac will start it (Batch 14);
// - why Start is greyed: this Mac lacks Claude Code or Rex, with where to
//   get it (Batch 14), as a quiet line naming every tool missing, with
//   Start's list greyed too (Batch 25, F-7); or the agent it names isn't on
//   this Mac (Batch 13, L-4), where a failed Start's line shows; else why the last
//   Start or Show in Rex didn't work, in one plain line (F-16), said to
//   VoiceOver as it appears (Batch 11, G-11);
// - on a task a run nobody watched ever changed: a plain line to read it
//   before starting it (security review, lead P-3). Such a run can rewrite
//   the title and notes of its task and hand it back, and Start then opens a
//   watched session told to do what those words say. A run that changed
//   nothing but left its own words on the trail (a note, a hand-back's
//   reason, a finish note) gets a line too, worded for that (retest, R-3):
//   the next agent reads the trail. It sits right under Start, and nothing
//   blocks Start.
// Text an agent wrote goes in as text only (textContent), set apart from the
// app's own words as a quote.
import type { AgentChoice, Detail, TaskId } from "../../window/contract.ts";
import { inFinishedReview, reviewActions } from "../agents/index.ts";
import { make } from "../edit/dom.ts";
import { installedEdits } from "../edit/edits.ts";
import { pickedNoUndo, startedNoUndo } from "../edit/notices.ts";
import { keysNowhere, landOn, lastInput } from "../keys/land.ts";
import { agentColour, agentName } from "../lists/words.ts";
import type { Shell } from "../shell/shell.ts";
import { splitLine } from "../trail/words.ts";
import { SETTLE_MS } from "../waiting/index.ts";
import { agentHere, failedStartWords, startable, startOffWords, stateOf, stateWords, type State } from "./state.ts";

/** Drop's tooltip: there is no delete, and nothing dropped is lost (Batch 9, item 6). */
export const DROP_TIP = "Take it off your list. It goes to Done, where you can bring it back.";

/** The agents Start can start, from the main process. */
let agents: AgentChoice[] = [];
/**
 * A pick from the list, by task, until it is kept on the task: with the
 * task's Who and Suggested agent as they were when picked. Once either
 * differs (the pick was kept, or the person changed one since), the task decides.
 */
const picked = new Map<TaskId, { name: string; who: string | null; suggested: string | null }>();
/** The task whose start is on its way. */
let busy: TaskId | null = null;
/**
 * Why the last Start or Show in Rex didn't work, for that task. A Show in
 * Rex failure names its session: once that session is no longer open on the
 * task, it no longer applies and goes (Batch 25, F-12).
 */
let said: { id: TaskId; text: string; session?: number } | null = null;
/**
 * The line saying why, kept for as long as that failure shows (Batch 11,
 * G-11). It is an alert, so VoiceOver says it as it appears. The row is drawn
 * afresh on every change, and a new alert would be said again: this one
 * element is put back each time, so it is said once.
 */
let failedLine: { for: { id: TaskId; text: string } | null; el: HTMLElement } | null = null;
/** What was drawn last, so an unchanged detail isn't drawn again (an open list would close). */
let drawn = "";

/** Corillo's chevron, as the lists draw it. */
function chevron(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 12 12", width: "12", height: "12", fill: "none", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) {
    svg.setAttribute(k, v);
  }
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "m3.5 4.75 2.5 2.5 2.5-2.5");
  svg.append(path);
  return svg;
}

/** Whether a pick is still on its way to the task: Who and Suggested agent are as they were when picked. */
const onItsWay = (d: Detail) => {
  const pick = picked.get(d.task.id);
  return pick !== undefined && pick.who === d.task.who && pick.suggested === d.task.suggestedAgent;
};

/** The agent Start will start: a pick on its way to the task, or the one the main process names for the task. */
function chosen(d: Detail): string {
  return onItsWay(d) ? picked.get(d.task.id)!.name : d.startWith;
}

/** Names match whatever their capitals: "Writer" on a task is the writer (Batch 7, R-2). */
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const labelOf = (name: string) => agents.find((a) => same(a.name, name))?.label ?? agentName(name);

async function loadAgents(shell: Shell): Promise<void> {
  try {
    agents = await shell.api.agents();
  } catch {
    agents = [];
  }
  drawn = "";
  renderStart(shell);
}

async function start(shell: Shell, d: Detail): Promise<void> {
  const id = d.task.id;
  // The keys were on Start: once it is done, they go to what takes its place (G-4).
  // So too when they were nowhere: Start from the Task menu or Command-R, which
  // takes them out of the agent list or a box first (Batch 25, F-11).
  // And when they were on the task's own row, which Start moves under Agents: it isn't drawn in Mine any more (reviewer, R-6).
  const onRow = keysOnRow(shell, id);
  const keys = shell.parts.start.contains(document.activeElement) || keysNowhere() || onRow;
  busy = id;
  said = null;
  renderStart(shell);
  let result;
  try {
    const going = shell.api.start(id, chosen(d));
    // Command-Z right after says it can't be undone, rather than take back an older change (review R-4).
    const edits = installedEdits();
    const agent = labelOf(chosen(d));
    result = await (edits ? edits.cantUndo(going, (r) => (r.ok ? startedNoUndo(agent, d.task.title) : null)) : going);
  } catch {
    result = { ok: false as const, message: "Something went wrong, and nothing was started." };
  }
  busy = null;
  if (result.ok) {
    picked.delete(id);
    if (result.message) shell.say(result.message);
  } else {
    said = { id, text: failedStartWords(labelOf(chosen(d)), result.message) };
  }
  await shell.reload();
  renderStart(shell);
  if (!keys || shell.state.detail?.task.id !== id) return;
  // Started: the keys wait in the row until Show in Rex takes Start's place,
  // then go to it (showWhenThere). Not started: Start again, to try again.
  if (result.ok) {
    showNext = id;
    showFromRow = onRow;
    showWhenThere(shell);
  } else if (keysInRow(shell)) landOn(firstAction(shell));
}

/** The task whose Show in Rex gets the keys once it shows: Start was pressed with the keys on it (G-4). */
let showNext: TaskId | null = null;
/** Start was chosen with the keys on the task's own row in the list (R-6). */
let showFromRow = false;

/** Whether the keys wait in the row of actions itself, on no control, or nowhere. */
const keysInRow = (shell: Shell) => keysNowhere() || document.activeElement === shell.parts.start.querySelector(".task-actions");

/** Whether the keys are on task `id`'s row in the list. */
const keysOnRow = (shell: Shell, id: TaskId) => {
  const active = document.activeElement;
  return active instanceof HTMLElement && shell.parts.view.contains(active) && active.matches(`.row[data-task-id="${id}"]`);
};

/** Where the keys may be taken from to Show in Rex: the row of actions, nowhere, or, when Start came with them on the task's row, that row or the list it left (R-6). */
const keysWaiting = (shell: Shell, id: TaskId) => keysInRow(shell) || (showFromRow && (keysOnRow(shell, id) || document.activeElement === shell.parts.view));

/**
 * Show in Rex comes once the session has a pane, often a moment after Start
 * is done: then the keys go to it, if they still wait in the row. If the person took
 * them elsewhere, or opened another task, they stay where the person put them.
 */
function showWhenThere(shell: Shell): void {
  if (showNext === null) return;
  if (shell.state.detail?.task.id !== showNext) {
    showNext = null;
    showFromRow = false;
    return;
  }
  const show = shell.parts.start.querySelector<HTMLElement>(".start-show");
  if (!show) return;
  const id = showNext;
  showNext = null;
  if (keysWaiting(shell, id)) landOn(show);
  showFromRow = false;
}

async function pick(shell: Shell, d: Detail, name: string): Promise<void> {
  const t = d.task;
  said = null;
  // Handed to an agent: the pick is who it is handed to now, so the button names it after a restart too (review F9). A hand-off waiting for the old agent is called off, as the store's trail line says. Else it is kept as the task's suggested agent.
  const changes = t.who !== null ? (same(t.who, name) ? null : { who: name }) : t.suggestedAgent !== null && same(t.suggestedAgent, name) ? null : { suggestedAgent: name };
  if (changes === null) {
    renderStart(shell);
    return;
  }
  const mine = { name, who: t.who, suggested: t.suggestedAgent };
  picked.set(t.id, mine);
  renderStart(shell);
  let kept = false;
  try {
    const going = shell.change({ op: "update", id: t.id, changes });
    const edits = installedEdits();
    // Command-Z right after says it can't be undone, rather than take back an older change (review R-4).
    kept = (await (edits ? edits.cantUndo(going, (r) => (r.ok ? pickedNoUndo(labelOf(name), t.title) : null)) : going)).ok;
  } finally {
    // Refused, or the window has moved on to another task: nothing on its way any more.
    if (picked.get(t.id) === mine && (!kept || shell.state.detail?.task.id !== t.id)) picked.delete(t.id);
    renderStart(shell);
  }
}

async function showInRex(shell: Shell, d: Detail, sessionId: number): Promise<void> {
  said = null;
  let result;
  try {
    result = await shell.api.showInRex(sessionId);
  } catch {
    result = { ok: false as const, message: "Something went wrong, and Rex wasn't shown." };
  }
  if (!result.ok) said = { id: d.task.id, text: result.message, session: sessionId };
  renderStart(shell);
}

/** Above Start, on a task a run nobody watched changed: its words may be that run's. */
export const CHANGED_UNWATCHED = "A run nobody watched changed this task. Read it before you start it.";
/** Above Start, on a task a run nobody watched wrote on, in its own words, without changing it (retest, R-3). */
export const WROTE_UNWATCHED = "A run nobody watched wrote on this task. Read it before you start it.";
/** Above Start, on a task whose only fence is a decision about it that a run nobody watched asked (B37-S6). */
export const ASKED_UNWATCHED = "A run nobody watched asked a decision about this task. Read that decision before you start it.";

/**
 * The line above Start, or null: on a task a run nobody watched changed, or
 * left its own words on (a note, a hand-back's reason, a finish note), since
 * the next agent is given the task with its trail. One line at most, and it
 * never blocks Start.
 */
function unwatchedWords(d: Detail): string | null {
  // A session the person started with the mark counts too: its change is kept as one nobody watched (B36-S6, B37-S6).
  const theirs = d.trail.filter((line) => (line.by.kind === "started session" || line.by.kind === "own session") && line.by.attended === false);
  if (theirs.some((line) => line.kind === "changed")) return CHANGED_UNWATCHED;
  if (d.askedByRun === true) return ASKED_UNWATCHED;
  if (theirs.some((line) => splitLine(line).own !== null)) return WROTE_UNWATCHED;
  return null;
}

/** A button in the row. Its focus key keeps the keys on it when the row is drawn again. */
function button(label: string, className: string, focusKey: string, act: () => void): HTMLButtonElement {
  const b = make("button", className, label);
  b.type = "button";
  b.dataset.focusKey = focusKey;
  b.addEventListener("click", act);
  return b;
}

/** The line saying why Start is greyed: the button and its list are described by it, for VoiceOver. */
const OFF_ID = "start-off-why";

/**
 * Why Start is greyed on the open task, or null: this Mac lacks Claude Code
 * or Rex (Batch 14), or its agent isn't on this Mac (Batch 13, L-4). The
 * keys and the Task menu ask too (src/renderer/keys/).
 */
export function startOff(shell: Shell): string | null {
  const d = shell.state.detail;
  return d && startable(d) ? startOffWords(d, chosen(d)) : null;
}

/**
 * Start with agent: one button in two joined parts, the main one naming the
 * agent and a chevron that opens the list. When Start can't run (this Mac
 * lacks Claude Code or Rex, or the agent isn't on it), the main part is
 * greyed and the list still offers the agents that are (Batch 13, L-4;
 * Batch 14); both are described by the line that says why.
 */
function startButton(shell: Shell, d: Detail): HTMLElement {
  const agent = chosen(d);
  const off = startOffWords(d, agent);
  const here = agentHere(d, agent);
  const split = make("div", "start-split");
  const main = button(busy === d.task.id ? "Starting…" : `Start with ${labelOf(agent)}`, "primary start-button", "start", () => void start(shell, d));
  main.disabled = busy !== null || off !== null;

  const box = make("span", "start-pick");
  const select = make("select", "start-pick-list");
  select.setAttribute("aria-label", "Pick another agent");
  select.dataset.focusKey = "pick";
  // Greyed with Start when this Mac lacks Claude Code or Rex: no agent can start
  // (Batch 25, F-7). Kept live when only the agent is missing: it is the way to another.
  select.disabled = busy !== null || Boolean(d.startNeeds);
  // Each agent once: one the Mac has, in any capitals, is that agent (R-2).
  const options = agents.some((a) => same(a.name, agent)) ? agents : [...agents, { name: agent, label: agentName(agent), about: "" }];
  for (const a of options) {
    const option = new Option(a.label, a.name, false, same(a.name, agent));
    if (a.about) option.title = a.about;
    // One this Mac doesn't have shows as chosen, so picking any other is a change, but can't be picked.
    if (!here && same(a.name, agent)) option.disabled = true;
    select.append(option);
  }
  if (off !== null) for (const part of [main, select]) part.setAttribute("aria-describedby", OFF_ID);
  select.addEventListener("change", () => void pick(shell, d, select.value));
  box.append(chevron(), select);
  split.append(main, box);
  return split;
}

/**
 * The first control in the open task's row of actions that can take the
 * keys: Start (or Show in Rex), else Mark done or Bring back. Null with no
 * task open. Where Return on the open row takes the keys (G-2), and where
 * they go after Approve (G-4).
 */
export function firstAction(shell: Shell): HTMLElement | null {
  const controls = shell.parts.start.querySelectorAll<HTMLButtonElement | HTMLSelectElement>(".task-actions button, .task-actions select");
  return [...controls].find((control) => !control.disabled) ?? null;
}

/** Whether the line above Start says a run nobody watched changed the task: the links' line then needn't say it again (src/renderer/links/, F12). */
export const changedLineShows = (d: Detail) => startable(d) && unwatchedWords(d) === CHANGED_UNWATCHED;

/**
 * The row of actions, first in every state: whatever the task's state
 * offers, and nothing it doesn't. A done or dropped task has only Bring back
 * (and Show in Rex while its session is still open). Mark done and Drop, or
 * Bring back, are one group, so the row wraps before them, never between.
 */
function actionsRow(shell: Shell, d: Detail): HTMLElement {
  const t = d.task;
  const finished = t.status === "done" || t.status === "dropped";
  const row = make("div", "task-actions");
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", "Actions");
  row.tabIndex = -1; // Where the keys wait when the button they were on is gone.
  const running = d.running;
  // As on the rows: only once it has a pane in Rex to go to.
  if (running !== null && running.place !== null) row.append(button("Show in Rex", "start-show", "show", () => void showInRex(shell, d, running.id)));
  else if (startable(d)) row.append(startButton(shell, d));
  const edits = installedEdits();
  if (edits === null) return row;
  const end = make("span", "task-actions-end");
  if (finished) {
    // In Review's "Finished by agents", its row's Looks good and Reopen (Batch 25, F-2); elsewhere Bring back.
    end.append(...(reviewActions(shell, d) ?? [button("Bring back", "edit-restore", "restore", () => void edits.restore(t))]));
  } else {
    const drop = button("Drop", "edit-drop", "drop", () => void edits.drop(t));
    drop.title = DROP_TIP;
    end.append(button("Mark done", "edit-finish", "finish", () => void edits.finish(t)), drop);
  }
  row.append(end);
  return row;
}

/** Someone's own words, set apart as a quote in their colour, never run into the app's sentence (Batch 6, W-5). */
function quote(text: string, agent: string | null): HTMLElement {
  const q = make("blockquote", "start-last", text);
  if (agent !== null) q.dataset.colour = agentColour(agent);
  return q;
}

/** Where the task stands, drawn: a line, a line with a dot, or a box with the agent's own words. */
function stateLine(s: State, words: string[]): HTMLElement {
  switch (s.kind) {
    case "in-progress":
    case "waiting":
    case "handoff": {
      // A dot and the state, as on the rows: filled while an agent works, an
      // outline while it waits to start, the accent on a task waiting for the person's OK.
      const line = make("div", `start-running start-${s.kind}`);
      line.append(make("span", "start-dot"), make("span", "start-status", words[0]));
      if (words[1] !== undefined) line.append(make("span", "start-why", words[1]));
      return line;
    }
    case "finished":
    case "session-open":
      return make("p", "start-note", words[0]);
    case "handed-back": {
      const box = make("div", "start-back");
      box.append(make("p", "start-back-line", words[0]), quote(s.reason, s.agent));
      if (s.open) box.append(make("p", "start-back-open", words[2]));
      return box;
    }
    case "stopped": {
      const box = make("div", "start-stopped");
      box.append(make("p", "start-stopped-line", words[0]));
      if (s.last === null) box.append(make("p", "start-last-none", words[1]));
      else box.append(make("p", "start-last-label", words[1]), quote(s.last, s.agent));
      return box;
    }
    case "not-started": {
      const box = make("div", "start-stopped");
      box.append(make("p", "start-stopped-line", words[0]));
      return box;
    }
    case "handoff-none": {
      // Warm, as a start that never got going: it waits for good until something runs the hand-offs (Batch 14, M-7).
      const box = make("div", "start-stopped start-handoff-none");
      box.append(make("p", "start-stopped-line", words[0]), make("p", "start-handoff-how", words[1]));
      return box;
    }
  }
}

function draw(shell: Shell, d: Detail): HTMLElement[] {
  const parts: HTMLElement[] = [actionsRow(shell, d)];
  const now = new Date();
  const state = stateOf(d, now);
  // Greyed, and why, where a failed Start's line shows: an older failure is no longer the news (Batch 13, L-4).
  const off = startable(d) ? startOffWords(d, chosen(d)) : null;
  const failed = off === null && said !== null && said.id === d.task.id ? said.text : null;
  // A Start that just failed says why in its own line; the one about a start that never got going would say it twice.
  if (state !== null && !(failed !== null && state.kind === "not-started")) {
    parts.push(stateLine(state, stateWords(state, `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`)));
  }
  if (off !== null) {
    // Not an alert: it says how the task is, not that something just happened. VoiceOver reads it with Start.
    // What this Mac lacks is a fact about the Mac, not about this task: a quiet line (Batch 25, F-7).
    const why = make("p", "start-off-why", off);
    why.id = OFF_ID;
    const line = make("div", d.startNeeds ? "start-off start-off-tools" : "start-off");
    line.append(why);
    parts.push(line);
  }
  if (failed !== null) {
    let line = failedLine !== null && failedLine.for === said ? failedLine.el : null;
    if (line === null) {
      line = make("div", "start-failed");
      line.setAttribute("role", "alert");
      line.append(make("p", "start-said", failed));
      failedLine = { for: said, el: line };
    }
    parts.push(line);
  }
  if (startable(d)) {
    const warning = unwatchedWords(d);
    if (warning !== null) parts.push(make("p", "start-changed", warning));
  }
  return parts;
}

export function installStart(shell: Shell): void {
  void loadAgents(shell);
  // The agent files may change while the app is open: read them again when the window comes back.
  window.addEventListener("focus", () => void loadAgents(shell));
}

export function renderStart(shell: Shell): void {
  const box = shell.parts.start;
  const d = shell.state.detail;
  if (!d) {
    if (drawn !== "") box.replaceChildren();
    drawn = "";
    return;
  }
  if (said !== null && said.id !== d.task.id) said = null;
  // A Show in Rex failure goes once its session is no longer open on the task (Batch 25, F-12).
  if (said?.session !== undefined && d.running?.id !== said.session) said = null;
  // A pick that has been kept, or that a later change to Who or Suggested agent overtook: the task decides from now on.
  if (picked.has(d.task.id) && !onItsWay(d)) picked.delete(d.task.id);
  const t = d.task;
  // What the state line says comes from these too: the latest trail line (a hand-back), the days, and the day it is now.
  const key = JSON.stringify([
    t.id, t.status, t.waitingForOk, t.who, t.suggestedAgent, d.startWith, t.handoffAt, t.finishedAt,
    d.running?.id ?? null, d.running?.agent ?? null, d.running?.place ?? null,
    d.stopped?.session.id ?? null, d.stopped?.session.place ?? null, d.stopped?.lastLine?.id ?? null,
    d.trail.at(-1)?.id ?? null, d.agents, d.startNeeds ?? null, d.handoffsStart ?? null, new Date().toDateString(),
    picked.get(t.id) ?? null, busy, said, agents, unwatchedWords(d), inFinishedReview(shell, t.id),
  ]);
  if (key === drawn) return;
  drawn = key;
  // The keys stay in the row when it is drawn again: on the same control, or,
  // when that one is gone (Mark done became Bring back) or greyed (Start,
  // while it starts), on the row itself, so Tab goes on from there. Never on
  // another button: a key held down would then press it too.
  const had = box.contains(document.activeElement) ? ((document.activeElement as HTMLElement).dataset.focusKey ?? "") : null;
  box.replaceChildren(...draw(shell, d));
  // An agent picked from the list with the pointer: the list isn't given the
  // keys again, so its ring doesn't stay as if the keys had picked it (G-19).
  if (had !== null && !(had === "pick" && lastInput() === "pointer")) {
    const same = box.querySelector<HTMLButtonElement | HTMLSelectElement>(`[data-focus-key="${CSS.escape(had)}"]`);
    // Show in Rex gone because its session stopped: Start is back in its place,
    // and the keys go to it, not the row around it (Batch 25, F-11). landOn: a key
    // held down as they land doesn't press it.
    const start = had === "show" && same === null ? box.querySelector<HTMLButtonElement>(".start-button:not(:disabled)") : null;
    // Looks good or Reopen gone once pressed (the task left Review): the keys go
    // to the first control now in the row, not the row around it (reviewer, R-9).
    // They settle there: a quick second Return or Space acts on nothing (B40-1).
    const next = (had === "looks-good" || had === "reopen") && same === null ? firstAction(shell) : null;
    if (start !== null) landOn(start);
    else if (next !== null) landOn(next, { settle: SETTLE_MS });
    else (same && !same.disabled ? same : box.querySelector<HTMLElement>(".task-actions"))?.focus({ preventScroll: true });
  }
  showWhenThere(shell);
}

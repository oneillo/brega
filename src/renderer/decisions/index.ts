// A decision, opened (Batch 36; spec, "Decisions"), in #detail-decision. Its
// row is drawn by the lists (src/renderer/lists/decision-rows.ts). Top to
// bottom: where it stands; the question; its facts (its ID, what it is for, who
// asked and when, the task it names); its files as buttons; why it's your call;
// what waits; the pick and why; the two or three options; a box for your words;
// then the trail.
//
// - You answer with one click: "OK, go with this" on the recommended option,
//   "Choose this" on another, or "Send thoughts only". The words in the box
//   go with whichever you click. No key presses them, as none presses
//   Approve. The notice says so, with Undo.
// - Until an agent has read your answer, "Change my answer" shows the
//   options and the box again, with your words in it. Once read, Undo and
//   change are refused, and it says so.
// - Each answer names the words you saw (their wordsAt, as first shown). If
//   the agent replaced them while you had it open, the view shows the new
//   words and says so in one line, and your next click is refused, once:
//   only a click after that refusal may answer the words it left on screen
//   (as a waiting reminder's Approve, src/renderer/waiting/reminders.ts).
//   After that refusal the answer buttons do nothing for SETTLE_MS, so a
//   double click can't answer words that were on screen for a split second.
// - The answer buttons' focus keys start "approve:", so a click where one
//   just came under the resting pointer is ignored for a moment, as for
//   Approve (src/renderer/waiting/index.ts).
// - "Change my answer" puts the keys on the first answer button, so the
//   buttons do nothing for SETTLE_MS after it, and a quick second press of
//   Return or Space answers nothing (security review B36-S2).
// - Words typed in the box belong to that decision: opening another lets
//   them go, as "Keep my answer" does (B36-S1).
// - From a run nobody watched it says so, and its files are words only.
// - Answered, done or withdrawn ones open read-only, with their trail.
// - Opening one marks nothing: only an agent listing by name marks an
//   answer read.
// - Escape closes it and the keys go back to its row; Escape in the box
//   leaves the box first.
//
// Nothing here approves a task or starts a session. Every word an agent
// wrote goes in as text, never as HTML.
import { buttonsFor } from "../../links/find.ts";
import { APP_NAME } from "../../name.ts";
import type { Decision, DecisionDetail, DecisionId, DecisionTrailEntry, Link } from "../../window/contract.ts";
import { make } from "../edit/dom.ts";
import { installedEdits } from "../edit/edits.ts";
import { landOn } from "../keys/land.ts";
import { DECIDED, setDecisionGroupOpen } from "../lists/decision-rows.ts";
import { buttonLabel, GONE_WORDS, linkTip } from "../links/index.ts";
import { byName, byWords, fullTime } from "../lists/words.ts";
import type { Shell } from "../shell/shell.ts";
import { howWords, pastInSentence, pastWords } from "../trail/words.ts";
import { SETTLE_MS } from "../waiting/index.ts";
import {
  ANSWER_HEADING,
  answeredWords,
  answerWords,
  askedWords,
  CHANGE_ANSWER,
  CHANGED_LINE,
  changedAnswerWords,
  changesWords,
  CHOOSE,
  KEEP_ANSWER,
  OK_PICK,
  OPTIONS_HEADING,
  optionButtonName,
  optionNumber,
  readLine,
  reasonWords,
  RECOMMENDED,
  recommendedWords,
  STATE_WORDS,
  staleLine,
  THROUGH_A_SESSION,
  taskWords,
  THOUGHTS_ONLY,
  TRAIL_HEADING,
  UNTIL_READ,
  undoneWords,
  UNWATCHED_LINE,
  WAITS_HEADING,
  WHY_HEADING,
  WORDS_HEADING,
  WORDS_HINT,
} from "./words.ts";

/** Said when Command-Z comes right after an answer: it never takes one back by itself. */
export const NO_COMMAND_Z = "Command-Z doesn't take back an answer. Use Undo on the notice, or Change my answer.";

/**
 * What the opened view remembers between redraws: which decision; the words
 * an answer may name (wordsAt as first shown, until a refusal has shown
 * newer ones); whether a click was refused as changed; whether the next
 * drawing is the one that refusal left on screen; until when the answer
 * buttons wait; whether you are changing your answer, and what you have typed.
 */
const opened = { id: null as DecisionId | null, answerable: "", refused: false, takeNext: false, holdUntil: 0, changing: false, typed: "" };

const hold = () => void (opened.holdUntil = performance.now() + SETTLE_MS);

/** Return from the open decision's row puts the keys on an answer button: it waits too, so a quick second Return answers nothing (B36-S9). */
export const holdAnswers = hold;

/** The last file opened and when, so a double click opens it once (as a task's links). */
let lastOpened = { target: "", at: 0 };
const ONCE_MS = 800;

/** Open one of its files, for your click: the main process checks it all again. */
function openFile(shell: Shell, id: DecisionId, link: Link): void {
  const now = performance.now();
  if (lastOpened.target === link.target && now - lastOpened.at < ONCE_MS) return;
  lastOpened = { target: link.target, at: now };
  shell.api.openDecisionFile(id, link.target).then(
    (result) => {
      if (!result.ok) shell.say(result.message, "failed");
    },
    () => shell.say("Something went wrong, and nothing was opened.", "failed"),
  );
}

/** The box's words now, if it is drawn. */
const boxWords = (shell: Shell) => shell.parts.decision.querySelector<HTMLTextAreaElement>(".decision-words")?.value ?? opened.typed;

/** Empty the box, drawn and kept, so the next drawing doesn't take its old words back. */
function emptyBox(shell: Shell): void {
  opened.typed = "";
  const box = shell.parts.decision.querySelector<HTMLTextAreaElement>(".decision-words");
  if (box) box.value = "";
}

/** Your answer: an option by its place, or thoughts only (null), with the box's words. */
async function answer(shell: Shell, decision: Decision, option: number | null): Promise<void> {
  if (opened.id !== decision.id || performance.now() < opened.holdUntil) return;
  const changing = decision.state === "answered";
  const words = boxWords(shell);
  const going = shell.api.decide({ op: "answer", id: decision.id, option, words, seen: opened.answerable });
  const edits = installedEdits();
  const result = await (edits ? edits.cantUndo(going, (r) => (r.ok ? NO_COMMAND_Z : null)) : going);
  if (!result.ok) {
    // Replaced since it was drawn: the next drawing shows the new words, and they are the ones a click may answer next.
    if (result.changed === true) {
      opened.refused = true;
      opened.takeNext = true;
      opened.typed = words;
      hold();
    }
    await shell.reload();
    shell.say(result.message, "failed");
    return;
  }
  opened.changing = false;
  emptyBox(shell);
  // It left the open list for "Closed this week": that opens, so its row shows, still open in the pane.
  setDecisionGroupOpen(DECIDED, true);
  await shell.reload();
  if (changing) shell.say(changedAnswerWords(decision.question));
  else shell.say(answeredWords(decision.question), "worked", () => void undo(shell, decision));
}

/** The notice's Undo: back to waiting for your answer. Refused once an agent has read it. */
async function undo(shell: Shell, decision: Decision): Promise<void> {
  shell.dropUndo();
  const result = await shell.api.decide({ op: "undo-answer", id: decision.id });
  await shell.reload();
  shell.say(result.ok ? undoneWords(decision.question) : result.message, result.ok ? "worked" : "failed");
}

/** A button of the view that does its one job once, even when clicked twice, and never moves the keys. */
function button(label: string, className: string, focusKey: string, act: () => Promise<void> | void): HTMLButtonElement {
  const el = make("button", className, label);
  el.type = "button";
  el.dataset.focusKey = focusKey;
  let working = false;
  el.addEventListener("click", () => {
    if (working) return;
    working = true;
    el.setAttribute("aria-disabled", "true");
    void Promise.resolve(act()).finally(() => {
      working = false;
      el.removeAttribute("aria-disabled");
    });
  });
  // A key held down presses it once.
  el.addEventListener("keydown", (event) => {
    if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
  });
  return el;
}

/** A part of the view with its heading, named by it for VoiceOver. */
function part(className: string, heading: string, ...content: (Node | string)[]): HTMLElement {
  const section = make("section", `decision-part ${className}`);
  const h = make("h3", "decision-heading", heading);
  h.id = `decision-${className}`;
  section.setAttribute("aria-labelledby", h.id);
  section.append(h, ...content);
  return section;
}

/** Where it stands, at the top, as a waiting task's and a working agent's. */
function stateLine(detail: DecisionDetail, now: Date): HTMLElement {
  const d = detail.decision;
  const line = make("div", "start-running decision-state");
  const dot = make("span", "start-dot");
  dot.setAttribute("aria-hidden", "true");
  let status: string;
  let why: string;
  if (d.state === "open") {
    status = STATE_WORDS.open;
    why = STATE_WORDS.openWhy;
  } else if (d.state === "answered") {
    status = STATE_WORDS.answered;
    why = d.answer?.readAt && d.answer.readBy ? readLine(byName(d.answer.readBy), pastInSentence(d.answer.readAt, now)) : STATE_WORDS.answeredUnread(d.name);
  } else {
    status = d.closedHow === "withdrawn" ? STATE_WORDS.withdrawn : STATE_WORDS.done;
    const who = d.closedBy ? byName(d.closedBy) : detail.askedBy;
    why = d.closedWhy ? `${who}: ${d.closedWhy}` : who;
  }
  line.dataset.state = d.state;
  line.append(dot, make("span", "start-status", status), make("span", "start-why", why));
  return line;
}

/** "D-7 · Home office · asked today, 9:12 AM by your session", each part kept apart for the eye. */
function factsLine(detail: DecisionDetail, now: Date): HTMLElement {
  const d = detail.decision;
  const facts = make("p", "decision-facts");
  const when = make("time", "decision-when", askedWords(pastInSentence(d.askedAt, now), detail.askedBy));
  when.dateTime = d.askedAt;
  when.title = `${fullTime(d.askedAt)}, by ${byWords(d.askedBy)}`;
  facts.append(make("span", "decision-ref", d.ref), make("span", "decision-for", d.name), when);
  return facts;
}

/** Its files: a button each, as a task's links have, with where it goes beside it; words only from a run nobody watched or for a file that may not open. */
function filesPart(shell: Shell, detail: DecisionDetail): HTMLElement | null {
  if (detail.files.length === 0) return null;
  const root = make("div", "open-links decision-files");
  const id = detail.decision.id;
  const linked = buttonsFor(detail.files.flatMap((f) => (f.link && f.link.gone !== true ? [f.link] : [])));
  for (const file of detail.files) {
    const item = make("div", "open-link");
    const link = file.link;
    if (link && link.gone !== true && linked.includes(link)) {
      const open = make("button", "open-button", buttonLabel(link));
      open.type = "button";
      open.title = linkTip(link);
      open.dataset.focusKey = `link:${link.target}`;
      open.addEventListener("click", (event) => {
        if (event.detail <= 1) openFile(shell, id, link);
      });
      item.append(open, make("span", "open-where", file.shown));
    } else {
      item.append(make("span", "open-where decision-file-words", file.shown));
      if (link?.gone === true) item.append(make("span", "decision-file-gone", GONE_WORDS));
    }
    root.append(item);
  }
  return root;
}

/** The options, each a card: its number and name, the pick marked, what it means and what it changes, and its button while you may answer. */
function optionsPart(shell: Shell, d: Decision, answering: boolean): HTMLElement {
  const list = make("ol", "decision-options");
  d.options.forEach((option, place) => {
    const card = make("li", "decision-option");
    const pick = place === d.pick;
    if (pick) card.classList.add("pick");
    if (d.answer?.option === place) card.classList.add("chosen");
    const head = make("div", "decision-option-head");
    head.append(make("span", "decision-option-name", `${optionNumber(place)}. ${option.name}`));
    if (pick) head.append(make("span", "row-tag decision-recommended", RECOMMENDED));
    if (answering) {
      const label = pick ? OK_PICK : CHOOSE;
      const press = button(label, pick ? "primary decision-answer" : "decision-answer", `approve:decision-${d.id}-${place}`, () => answer(shell, d, place));
      press.setAttribute("aria-label", optionButtonName(label, place, option.name));
      head.append(press);
    }
    card.append(head, make("p", "decision-option-means", option.means), make("p", "decision-option-changes", changesWords(option.changes)));
    list.append(card);
  });
  return part("options", OPTIONS_HEADING, list);
}

/** The box for your words, and "Send thoughts only". */
function wordsPart(shell: Shell, d: Decision): HTMLElement {
  const box = make("textarea", "decision-words");
  box.rows = 3;
  box.placeholder = WORDS_HINT;
  box.value = opened.typed;
  box.dataset.focusKey = `decision-words:${d.id}`;
  box.addEventListener("input", () => void (opened.typed = box.value));
  const thoughts = button(THOUGHTS_ONLY, "decision-thoughts", `approve:decision-${d.id}-thoughts`, () => answer(shell, d, null));
  const actions = make("div", "decision-actions");
  actions.append(thoughts);
  if (opened.changing) {
    actions.append(
      button(KEEP_ANSWER, "link-button decision-keep", `decision-keep:${d.id}`, () => {
        opened.changing = false;
        emptyBox(shell);
        renderDecision(shell);
      }),
    );
  }
  const section = part("words", WORDS_HEADING, box, actions);
  // The box is named by its heading, as the rest of the view.
  box.setAttribute("aria-labelledby", "decision-words");
  return section;
}

/** Your answer, as kept: what you chose, your words, when; then "Change my answer" until an agent reads it. */
function answerPart(shell: Shell, detail: DecisionDetail, now: Date): HTMLElement | null {
  const d = detail.decision;
  const a = d.answer;
  if (!a) return null;
  const box = make("div", "decision-answer-box");
  const chosen = answerWords({ option: a.option, optionName: a.option === null ? null : (d.options[a.option]?.name ?? null), wasPick: a.option === d.pick });
  box.append(make("p", "decision-answer-chosen", chosen));
  if (a.words !== "") box.append(make("blockquote", "decision-answer-words", a.words));
  const when = make("time", "decision-answer-when", `${pastWords(a.at, now)}, ${a.through === "session" ? THROUGH_A_SESSION : `in ${APP_NAME}`}.`);
  when.dateTime = a.at;
  when.title = fullTime(a.at);
  box.append(when);
  const section = part("answer", ANSWER_HEADING, box);
  if (detail.canChangeAnswer && !opened.changing) {
    const row = make("div", "decision-actions");
    row.append(
      button(CHANGE_ANSWER, "decision-change", `decision-change:${d.id}`, () => {
        opened.changing = true;
        opened.typed = a.words;
        // The keys land on an answer button: it waits a moment, so a quick second press doesn't answer (B36-S2).
        hold();
        renderDecision(shell);
        landOn(shell.parts.decision.querySelector<HTMLElement>(".decision-answer"));
      }),
      make("span", "decision-until", UNTIL_READ),
    );
    section.append(row);
  }
  return section;
}

/** Its trail, oldest first: who, how, when, and what, in plain words. Read-only. */
function trailPart(trail: DecisionTrailEntry[], now: Date): HTMLElement {
  const list = make("ol", "trail decision-trail");
  for (const line of trail) {
    const li = make("li", "trail-line");
    li.dataset.kind = line.kind;
    const head = make("div", "trail-by");
    const who = make("span", "trail-who", byName(line.by));
    who.title = byWords(line.by);
    head.append(who);
    const how = howWords(line.by);
    if (how !== "") head.append(make("span", "trail-how", how));
    const when = make("time", "trail-when", pastWords(line.at, now));
    when.dateTime = line.at;
    when.title = fullTime(line.at);
    head.append(when);
    li.append(head, make("p", "trail-text", line.text));
    list.append(li);
  }
  return part("trail", TRAIL_HEADING, list);
}

/** The open decision, drawn into #detail-decision (the shell's drawer). Nothing open: empty. */
export function renderDecision(shell: Shell): void {
  const root = shell.parts.decision;
  const detail = shell.state.decision === null ? null : shell.state.decisionDetail;
  if (detail === null || detail.decision.id !== shell.state.decision) {
    opened.id = null;
    root.replaceChildren();
    return;
  }
  const d = detail.decision;
  // The box on screen may be another decision's, when one is opened straight from another's row.
  const drawn = root.querySelector<HTMLElement>(".decision-open")?.dataset.decisionId ?? null;
  if (opened.id !== d.id) {
    Object.assign(opened, { id: d.id, answerable: d.wordsAt, refused: false, takeNext: false, holdUntil: 0, changing: false, typed: "" });
  } else if (opened.takeNext) {
    opened.answerable = d.wordsAt;
    opened.takeNext = false;
    hold();
  }
  if (d.state !== "answered" || !detail.canChangeAnswer) opened.changing = false;
  // Keep what you typed across a redraw of the same decision only: words typed for one never go with another (B36-S1).
  const box = drawn === String(d.id) ? root.querySelector<HTMLTextAreaElement>(".decision-words") : null;
  if (box) opened.typed = box.value;
  const had = root.contains(document.activeElement) ? ((document.activeElement as HTMLElement).dataset.focusKey ?? null) : null;
  const caret = box && document.activeElement === box ? [box.selectionStart, box.selectionEnd] : null;
  const now = new Date();
  const answering = d.state === "open" || opened.changing;

  const view = make("article", "decision-open");
  view.dataset.decisionId = String(d.id);
  view.setAttribute("aria-label", d.question);
  view.append(stateLine(detail, now));
  if (opened.refused || d.wordsAt !== opened.answerable) view.append(make("p", "decision-changed", CHANGED_LINE));
  if (d.unwatched) view.append(make("p", "decision-unwatched", UNWATCHED_LINE));
  const head = make("div", "decision-head");
  head.append(make("h2", "decision-question", d.question), factsLine(detail, now));
  if (detail.taskTitle !== null) head.append(make("p", "decision-task", taskWords(detail.taskTitle)));
  view.append(head);
  const files = filesPart(shell, detail);
  if (files) view.append(files);

  const why = make("p", "decision-why");
  why.append(make("span", "row-tag decision-reason", reasonWords(d.reason)), " ", make("span", "decision-why-words", d.reasonWhy));
  const whyPart = part("why", WHY_HEADING, why);
  if (detail.notConfirmedDays !== null) whyPart.append(make("p", "decision-stale", staleLine(detail.notConfirmedDays, d.name)));
  view.append(whyPart, part("waits", WAITS_HEADING, make("p", "decision-text", d.whatWaits)));
  const answered = answerPart(shell, detail, now);
  if (answered && !opened.changing) view.append(answered);
  // Answered: your answer stands in for the pick and the options, until you change it. Withdrawn unanswered: they stay, to read.
  if (!answered || opened.changing) {
    view.append(part("pick", recommendedWords(d.pick), make("p", "decision-text", d.pickWhy)));
    view.append(optionsPart(shell, d, answering));
  }
  if (answering) view.append(wordsPart(shell, d));
  view.append(trailPart(detail.trail, now));

  root.replaceChildren(view);
  // The keys stay where they were in it across a redraw, the caret too.
  if (had !== null) {
    const back = root.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(had)}"]`);
    if (back) {
      back.focus({ preventScroll: true });
      if (caret && back instanceof HTMLTextAreaElement) back.setSelectionRange(caret[0] ?? null, caret[1] ?? null);
    } else {
      // Gone (answered: the answer buttons go): "Change my answer", else an
      // answer button, else its first button, else its row. They settle there,
      // so a quick second Return or Space acts on nothing (B40-4).
      const to =
        root.querySelector<HTMLElement>(".decision-change") ??
        root.querySelector<HTMLElement>(".decision-answer") ??
        root.querySelector<HTMLElement>("button") ??
        shell.parts.view.querySelector<HTMLElement>(`.row[data-decision-id="${d.id}"]`);
      landOn(to, { settle: SETTLE_MS });
    }
  }
}

/** Escape in the opened decision (not in its box, which Escape leaves first) closes it, and the keys go back to its row. */
export function installDecisions(shell: Shell): void {
  shell.parts.decision.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.defaultPrevented) return;
    if (event.target instanceof HTMLTextAreaElement) return;
    const id = shell.state.decision;
    if (id === null) return;
    event.preventDefault();
    void shell.openDecision(null).then(() => {
      const row = shell.parts.view.querySelector<HTMLElement>(`.row[data-decision-id="${id}"]`);
      if (row) landOn(row);
    });
  });
}

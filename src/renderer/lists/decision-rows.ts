// The Decisions tab's list (Batch 36; spec, "Decisions: the calls only he
// can make"): the open decisions in a group for each name, the group with
// the oldest decision first, then "Closed this week". The lists (index.ts)
// put these in #view and give them the keys every list has: the arrows,
// Return, Escape, Left to a group's name, one Tab stop. The opened decision
// is src/renderer/decisions/.
//
// What the lists count on, so keep it:
// - Each group is <section class="group" data-group="decision:<name's key>">
//   (or data-group="decided" for "Closed this week"), with a heading button
//   that opens and closes it, and its rows in <ol class="rows">.
// - Each row is <li class="row row-decision" data-decision-id="<id>">, with
//   aria-selected and aria-current on the one open in the pane. It has no
//   box to tick and can't be dragged: only his click on its answer buttons,
//   opened, answers it.
//
// Every word an agent wrote goes in as text (textContent), never as HTML.
import type { DecisionGroup, DecisionId, DecisionRow, View } from "../../window/contract.ts";
import { agentColour, dayOfMoment, dayWords, fullTime, OWN_SESSION_WORDS } from "./words.ts";
import { make } from "../edit/dom.ts";
import { chevron } from "../shell/marks.ts";
import { ageWords, CLOSED_THIS_WEEK, closedLine, decisionCount, decisionRowName, DECISIONS_HOLD, EMPTY_DECISIONS, openLine } from "../decisions/words.ts";

/** The group key of "Closed this week". */
export const DECIDED = "decided";

/** A name's group key. */
export const nameGroup = (key: string) => `decision:${key}`;

/** Whether a group is one of the Decisions tab's. */
export const isDecisionGroup = (key: string) => key === DECIDED || key.startsWith("decision:");

/**
 * Which of the tab's groups he closed (a name's) or opened ("Closed this
 * week"). The names' groups start open; "Closed this week" starts closed, a
 * line he opens when he wants it. Kept while the window is open.
 */
const toggled = new Set<string>();

/** Whether a group of the tab is open now. */
export const decisionGroupOpen = (key: string) => (key === DECIDED ? toggled.has(key) : !toggled.has(key));

/** Open or close a group of the tab, at his click. */
export function setDecisionGroupOpen(key: string, open: boolean): void {
  if ((key === DECIDED) === open) toggled.add(key);
  else toggled.delete(key);
}

/** Who asked, on its colour for an agent Brega started; "Your session" as Review shows it, with what that means on its tooltip. */
function whoChip(row: DecisionRow): HTMLElement {
  if (!row.agent) {
    const chip = make("span", "row-who own-session", row.askedBy);
    chip.title = OWN_SESSION_WORDS;
    return chip;
  }
  const chip = make("span", "row-who", row.askedBy);
  chip.dataset.colour = agentColour(row.agent);
  return chip;
}

function drawRow(row: DecisionRow, open: DecisionId | null, today: string, now: Date): HTMLLIElement {
  const li = make("li", "row row-decision");
  li.dataset.decisionId = String(row.id);
  li.dataset.focusKey = `decision:${row.id}`;
  li.dataset.state = row.state;
  li.tabIndex = -1;
  li.setAttribute("aria-label", decisionRowName(row, now));
  if (row.id === open) {
    li.setAttribute("aria-selected", "true");
    li.setAttribute("aria-current", "true");
  }
  // The tick column stays, empty, so the questions start where the names over them start.
  const tick = make("span", "row-tick");
  tick.setAttribute("aria-hidden", "true");
  const meta = make("span", "row-meta");
  meta.append(whoChip(row));
  // Open: how long it has waited. Closed: the day it left the open list.
  const closed = row.state !== "open" && row.closedAt !== undefined;
  const at = closed ? row.closedAt! : row.askedAt;
  const when = make("time", "row-day", closed ? dayWords(dayOfMoment(at), today) : ageWords(at, now));
  when.dateTime = at;
  when.title = fullTime(at);
  meta.append(when);
  const main = make("div", "row-main");
  main.append(make("span", "row-title", row.question), meta);
  const line = make("p", "row-decision-line", row.state === "open" ? openLine(row) : closedLine(row));
  line.setAttribute("aria-hidden", "true");
  if (row.state === "open" && row.notConfirmedDays !== null) line.classList.add("stale");
  li.append(tick, main, line);
  return li;
}

function drawGroup(key: string, title: string, rows: DecisionRow[], open: DecisionId | null, today: string, now: Date): HTMLElement {
  const section = make("section", "group");
  section.dataset.group = key;
  const shown = decisionGroupOpen(key);
  if (!shown) section.classList.add("closed");
  const heading = make("h2", "group-name");
  const button = make("button", "group-heading");
  button.dataset.focusKey = `group:${key}`;
  button.setAttribute("aria-expanded", String(shown));
  button.setAttribute("aria-label", `${title}, ${decisionCount(rows.length)}`);
  button.append(chevron(), make("span", "group-title", title), make("span", "group-count", String(rows.length)));
  heading.append(button);
  const list = make("ol", "rows");
  if (shown) for (const row of rows) list.append(drawRow(row, open, today, now));
  section.append(heading, list);
  return section;
}

/** The tab with nothing in it at all: a quiet mark, what it says, and what will ever arrive here (as Review's). */
function empty(): HTMLElement {
  const block = make("div", "review-empty decisions-empty");
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 16 16", width: "16", height: "16", fill: "none", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: "review-empty-mark" })) {
    svg.setAttribute(k, v);
  }
  const circle = document.createElementNS(ns, "circle");
  for (const [k, v] of Object.entries({ cx: "8", cy: "8", r: "6.25" })) circle.setAttribute(k, v);
  const tick = document.createElementNS(ns, "path");
  tick.setAttribute("d", "m5.25 8.25 1.875 1.875 3.625-3.875");
  svg.append(circle, tick);
  block.append(svg, make("p", "view-empty", EMPTY_DECISIONS), make("p", "view-empty-what", DECISIONS_HOLD));
  return block;
}

/** What the Decisions tab's list holds: its groups, or the empty line. With none open, only "Closed this week" if it has any. */
export function drawDecisionList(view: View, open: DecisionId | null, now: Date): HTMLElement[] {
  const groups: DecisionGroup[] = view.decisionGroups ?? [];
  const closed = view.closedThisWeek ?? [];
  const parts: HTMLElement[] = groups.map((g) => drawGroup(nameGroup(g.key), g.name, g.rows, open, view.today, now));
  if (groups.length === 0) parts.push(empty());
  if (closed.length > 0) parts.push(drawGroup(DECIDED, CLOSED_THIS_WEEK, closed, open, view.today, now));
  return parts;
}

/** Whether the view holds this decision as a row: open, or under "Closed this week". */
export const decisionInView = (view: View | null, id: DecisionId) =>
  (view?.decisionGroups ?? []).some((g) => g.rows.some((r) => r.id === id)) || (view?.closedThisWeek ?? []).some((r) => r.id === id);

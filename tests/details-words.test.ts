// The words a task's details say about it (Batch 10, builder D), without
// the window: the line about where it stands under the row of actions, a
// Start that failed, the trail as the person would say it, and what a link's button
// says. The window's own tests (details-*.test.ts) check where they show.
import test from "node:test";
import assert from "node:assert/strict";
import { buttonLabel } from "../src/renderer/links/index.ts";
import { failedStartWords, stateOf, stateWords, type State } from "../src/renderer/start/state.ts";
import { appWords, howWords } from "../src/renderer/trail/words.ts";
import type { By, Day, SessionRecord, Task, TrailEntry } from "../src/store/types.ts";
import type { Detail, Link } from "../src/window/contract.ts";

const TODAY: Day = "2026-11-13"; // A Friday.
const NOW = new Date(2026, 10, 13, 10, 0);
const at = (day: Day, hour: number) => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8)), hour).toISOString();

const by = (kind: By["kind"], more: Partial<By> = {}): By => ({ kind, via: kind === "app" ? null : "connector", sessionId: null, agent: null, attended: null, ...more });
const YOU = by("you", { via: "window" });
const writerIn = (session: number, attended = true) => by("started session", { sessionId: session, agent: "writer", attended });

const task = (more: Partial<Task> = {}): Task =>
  ({
    id: 3, ref: "T-3", title: "Draft the blog intro", notes: "", deferUntil: null, due: TODAY, repeat: null, who: null, suggestedAgent: null,
    status: "open", position: 1, handoffAt: null, handoffTries: 0, waitingForOk: false, approvedAt: null, origin: YOU,
    createdAt: at(TODAY, 9), updatedAt: at(TODAY, 9), finishedAt: null, finishedBy: null, nextId: null,
    ...more,
  }) as Task;

let lineId = 0;
const line = (kind: TrailEntry["kind"], text: string, who: By = YOU, when = at(TODAY, 9)): TrailEntry => ({ id: ++lineId, taskId: 3, at: when, by: who, kind, text });

const session = (more: Partial<SessionRecord> = {}): SessionRecord =>
  ({ id: 1, ref: "S-1", taskId: 3, agent: "writer", attended: true, startedBy: "window", handoff: false, place: "pane-1", startedAt: at(TODAY, 9), endedAt: null, endedUnfinished: null, ...more }) as SessionRecord;

const AGENTS = [
  { name: "claude", label: "Claude", about: "" },
  { name: "trainer", label: "Trainer", about: "" },
  { name: "writer", label: "Writer", about: "" },
];

const detail = (more: Partial<Detail> = {}): Detail => ({
  task: task(),
  trail: [line("made", "Made this task.")],
  running: null,
  stopped: null,
  startWith: "claude",
  agents: AGENTS,
  guess: null,
  madeIn: null,
  links: [],
  ...more,
});

/** The words of the state, as the pane draws them: its line, then any line under it. */
const said = (d: Detail): string[] | null => {
  const state: State | null = stateOf(d, NOW);
  return state === null ? null : stateWords(state, TODAY);
};

test("a task the person has, with nothing going on, has no line about its state", () => {
  assert.equal(said(detail()), null);
  // Who set to an agent, with no hand-off: its line is by Who, not here (F-12).
  assert.equal(said(detail({ task: task({ who: "writer" }) })), null);
});

test("an agent working on it, and one it is handed to for later (the day only)", () => {
  assert.deepEqual(said(detail({ task: task({ status: "in_progress", who: "writer" }), running: session() })), ["In progress with Writer"]);
  const tomorrow9 = new Date(2026, 10, 14, 9).toISOString();
  assert.deepEqual(said(detail({ task: task({ who: "trainer", handoffAt: tomorrow9 }) })), ["Trainer starts it tomorrow"]);
  const monday = new Date(2026, 10, 16, 9).toISOString();
  assert.deepEqual(said(detail({ task: task({ who: "trainer", handoffAt: monday }) })), ["Trainer starts it Monday"]);
  const past = new Date(2026, 10, 13, 8).toISOString();
  assert.deepEqual(said(detail({ task: task({ who: "trainer", handoffAt: past }) })), ["Trainer starts it as soon as it can"]);
  // Handed to an agent this Mac doesn't have: it can't start, so no day (the line by Who says why).
  assert.equal(said(detail({ task: task({ who: "ghost", handoffAt: tomorrow9 }) })), null);
});

test("done or dropped: the day, not that there is nothing to start (F-24)", () => {
  const done = task({ status: "done", finishedAt: at(TODAY, 9), finishedBy: YOU });
  assert.deepEqual(said(detail({ task: done })), ["Done today"]);
  assert.deepEqual(said(detail({ task: { ...done, status: "dropped", finishedAt: at("2026-11-12", 18) } })), ["Dropped yesterday"]);
  assert.deepEqual(said(detail({ task: { ...done, finishedAt: at("2026-11-09", 18) } })), ["Done Nov 9"]);
  // Its session still open in Rex.
  assert.deepEqual(said(detail({ task: done, running: session() })), ["Done today. Writer's session is still open."]);
});

test("waiting for the person's OK: one calm line", () => {
  assert.deepEqual(said(detail({ task: task({ waitingForOk: true }) })), ["Waiting for your OK", "No agent can start on it until you approve it below."]);
});

test("handed back: who, and its reason, which agrees with Who even while its session is still open (F-11, F-13)", () => {
  const back = [line("session_started", "Started Writer on it in session S-1, from the window."), line("handed_back", "Handed back to you: The tone is your call.", writerIn(1))];
  assert.deepEqual(said(detail({ trail: back })), ["Writer handed it back:", "The tone is your call."]);
  // The session hasn't closed yet: no "In progress with Writer" over Who, which says You.
  assert.deepEqual(said(detail({ trail: back, running: session() })), ["Writer handed it back:", "The tone is your call.", "Its session is still open."]);
  // Started again since, handed off since, or with an agent under Who: it isn't the news any more.
  assert.equal(said(detail({ trail: [...back, line("session_started", "Started Writer on it in session S-2, from the window.")] })), null);
  assert.equal(said(detail({ task: task({ who: "writer" }), trail: back })), null);
  assert.equal(said(detail({ task: task({ status: "done", finishedAt: at(TODAY, 9), finishedBy: YOU }), trail: [...back, line("done", "Marked it done.")] }))![0], "Done today");
});

test("stopped before it was done, and a start that never got going (F-11, F-16)", () => {
  const stopped = session({ endedAt: at(TODAY, 10), endedUnfinished: true });
  const note = line("note", "Outlined three openings.", writerIn(1));
  assert.deepEqual(said(detail({ stopped: { session: stopped, lastLine: note } })), ["Writer stopped before it was done.", "Its last note:", "Outlined three openings."]);
  assert.deepEqual(said(detail({ stopped: { session: stopped, lastLine: null } })), ["Writer stopped before it was done.", "It left no note on the trail."]);
  assert.deepEqual(said(detail({ stopped: { session: { ...stopped, place: null }, lastLine: null } })), ["Writer didn't start. The trail says why."]);
});

test("a Start that failed: one plain line naming the agent and what went wrong, without the task's number or Rex's own words (F-16)", () => {
  assert.equal(
    failedStartWords("Writer", "Writer wasn't started on T-3: Rex couldn't open a tab for it (the stand-in was told to fail new)."),
    "Writer didn't start: Rex couldn't open a tab for it. Try again.",
  );
  assert.equal(
    failedStartWords("Claude", "Rex can't be reached (can't reach the Rex server), so nothing was started. Open Rex and try again."),
    "Claude didn't start: Rex isn't running. Open Rex and try again.",
  );
  assert.equal(failedStartWords("Researcher", "Researcher wasn't started on T-1: there is no agent called Researcher on this Mac."), "Researcher didn't start: there is no agent called Researcher on this Mac.");
  assert.equal(failedStartWords("Claude", "Claude wasn't started on T-12: Claude Code isn't installed (no claude command found)."), "Claude didn't start: Claude Code isn't installed.");
  // As the window gets it: the main process puts the task's title where its number was (F-7), quotes and all.
  assert.equal(failedStartWords("Writer", `Writer wasn't started on "Say "hi" to Sam": Rex couldn't open a tab for it (the stand-in was told to fail new).`), "Writer didn't start: Rex couldn't open a tab for it. Try again.");
  assert.equal(failedStartWords("Writer", "Writer wasn't started on that task: there is no agent called Writer on this Mac."), "Writer didn't start: there is no agent called Writer on this Mac.");
  assert.equal(failedStartWords("Writer", "Writer wasn't started on T-3: its session didn't start in Rex within 10 seconds."), "Writer didn't start: its session didn't start in Rex within 10 seconds. Try again.");
  // Rex's words with brackets inside brackets are taken off whole.
  assert.equal(failedStartWords("Writer", "Writer wasn't started on T-3: Rex couldn't open a tab for it (rex said: bad (2))."), "Writer didn't start: Rex couldn't open a tab for it. Try again.");
  // Anything else is said as it came.
  assert.equal(failedStartWords("Writer", "Something went wrong, and nothing was started."), "Something went wrong, and nothing was started.");
});

test("the trail as the person would say it: days as the window writes them, no session numbers, no brackets inside brackets (F-39)", () => {
  const t = { ref: "T-3" };
  assert.equal(appWords("Changed Due from 2026-11-13 to 2026-11-16.", YOU, t, TODAY), "Changed Due from Fri, Nov 13 to Mon, Nov 16.");
  assert.equal(appWords("Deferred it until 2027-01-04.", YOU, t, TODAY), "Deferred it until Mon, Jan 4, 2027.");
  assert.equal(appWords("Started Writer on it in session S-1, from the window.", YOU, t, TODAY), "Started Writer on it, from the window.");
  assert.equal(appWords("Session S-4 (Writer) ended.", writerIn(4), t, TODAY), "Writer's session ended.");
  assert.equal(
    appWords("Session S-4 (Writer) ended before T-3 was done, so it is back with you (its tab in Rex is gone).", by("app"), t, TODAY),
    "Writer's session ended before it was done, so it is back with you (its tab in Rex is gone).",
  );
  assert.equal(
    appWords("Session S-4 (Writer) ended before T-3 was done, so it is back with you (Rex couldn't open a tab for it (the stand-in was told to fail new)).", by("app"), t, TODAY),
    "Writer's session ended before it was done, so it is back with you. Rex couldn't open a tab for it (the stand-in was told to fail new).",
  );
  // Another task's number is a different task: left as it is.
  assert.equal(appWords("Made this task, the next one after T-2 (it repeats every week).", by("app"), t, TODAY), "Made this task, the next one after T-2 (it repeats every week).");
});

test("who did it, without session numbers: only that nobody watched, or where you did it", () => {
  assert.equal(howWords(writerIn(3)), "");
  assert.equal(howWords(writerIn(3, false)), "nobody watching");
  assert.equal(howWords(by("you", { via: "command line" })), "at the command line");
  assert.equal(howWords(by("own session")), "", "its name, Your session, says it (Batch 26, B-19)");
});

test("a page's button names its site (F-30)", () => {
  const web = (target: string): Link => ({ kind: "web", start: 0, end: target.length, target, shown: target, app: null, ownLine: true });
  assert.equal(buttonLabel(web("https://example.com/lease/overview")), "Open example.com");
  assert.equal(buttonLabel(web("https://www.example.org/a?b=c")), "Open example.org");
  assert.equal(buttonLabel(web("http://docs.example.net:8080/x")), "Open docs.example.net");
  const file = (target: string, app: Link["app"] = null): Link => ({ kind: "file", start: 0, end: 1, target, shown: target, app, ownLine: true });
  assert.equal(buttonLabel(file("/Users/x/Documents/q4-budget.xlsx")), "Open q4-budget.xlsx");
  assert.equal(buttonLabel(file("/Users/x/Documents/spec.md", "Corillo")), "Open spec.md in Corillo");
});

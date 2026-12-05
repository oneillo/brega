// The words the lists use for days, times, who and status: plain, short, and
// the same everywhere. These run without the window.
import test from "node:test";
import assert from "node:assert/strict";
import { APP_NAME } from "../src/name.ts";
import type { By } from "../src/store/index.ts";
import {
  agentColour,
  agentName,
  AGENT_COLOURS,
  backWords,
  byName,
  byWords,
  dayWords,
  GROUP_HEADINGS,
  statusName,
} from "../src/renderer/lists/words.ts";

const EN = "en-US";
const TODAY = "2026-11-12"; // A Thursday.

const by = (kind: By["kind"], more: Partial<By> = {}): By => ({ kind, via: null, sessionId: null, agent: null, attended: null, ...more });

test("a day reads as today, tomorrow, yesterday, a weekday this week ahead, then a date, with the year only when it isn't this one", () => {
  assert.equal(dayWords(TODAY, TODAY, EN), "Today");
  assert.equal(dayWords("2026-11-13", TODAY, EN), "Tomorrow");
  assert.equal(dayWords("2026-11-11", TODAY, EN), "Yesterday");
  assert.equal(dayWords("2026-11-14", TODAY, EN), "Saturday");
  assert.equal(dayWords("2026-11-18", TODAY, EN), "Wednesday", "six days ahead is still a weekday");
  assert.equal(dayWords("2026-11-19", TODAY, EN), "Nov 19", "a week ahead is a date, so it can't be read as this Thursday");
  assert.equal(dayWords("2026-11-09", TODAY, EN), "Nov 9", "a past day is a date, never a weekday");
  assert.equal(dayWords("2027-01-04", TODAY, EN), "Jan 4, 2027");
  assert.equal(dayWords("2025-12-30", TODAY, EN), "Dec 30, 2025");
});

test("a deferred task says the day it comes back", () => {
  assert.equal(backWords("2026-11-13", TODAY, EN), "Comes back tomorrow");
  assert.equal(backWords("2026-11-16", TODAY, EN), "Comes back Monday");
  assert.equal(backWords("2026-12-01", TODAY, EN), "Comes back Dec 1");
});

test("agents' names read as names", () => {
  assert.equal(agentName("writer"), "Writer");
  assert.equal(agentName("claude"), "Claude");
  assert.equal(agentName("financial-advisor"), "Financial advisor");
});

test("who did something, in a word and in a phrase, for every kind of caller", () => {
  assert.equal(byName(by("you", { via: "window" })), "You");
  assert.equal(byWords(by("you", { via: "window" })), "you, in the window");
  assert.equal(byWords(by("you", { via: "command line" })), "you, at the command line");
  assert.equal(byName(by("own session", { via: "connector" })), "Your session");
  assert.equal(byWords(by("own session", { via: "connector" })), "an agent, in a session you opened yourself");
  assert.equal(byName(by("started session", { agent: "writer", attended: true })), "Writer");
  assert.equal(byWords(by("started session", { agent: "writer", attended: true })), `Writer, started from ${APP_NAME}`);
  assert.equal(byWords(by("started session", { agent: "writer", attended: false })), "Writer, with nobody watching");
  assert.equal(byName(by("app")), APP_NAME, "the app's own changes carry its name, from the one place it is kept");
});

test("an agent always gets the same colour, one of Corillo's façade pastels", () => {
  for (const name of ["writer", "trainer", "financial-advisor", "claude"]) {
    assert.ok(AGENT_COLOURS.includes(agentColour(name)));
    assert.equal(agentColour(name), agentColour(name));
  }
});

test("statuses and group headings are plain words", () => {
  assert.deepEqual(["open", "in_progress", "done", "dropped"].map((s) => statusName(s as never)), ["Open", "In progress", "Done", "Dropped"]);
  assert.deepEqual(Object.values(GROUP_HEADINGS), ["Past due", "Today", "Tomorrow", "Upcoming", "No date", "Waiting for your OK", "Finished by agents", "Found in all tasks"]);
});

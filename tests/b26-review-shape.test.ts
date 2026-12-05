// Batch 26, Part C (review/batch-26/maintain.md, items 1, 2 and 4): the
// Mac's day, a moment as "2026-11-12 09:03", and "today" or "yesterday" in a
// sentence were each written in several places, and are now written once.
// A change of shape only: these exact strings were the same before it.
import test from "node:test";
import assert from "node:assert/strict";
import { localDay } from "../src/cli/args.ts";
import { localTime } from "../src/cli/words.ts";
import { firstMessage } from "../src/launch/message.ts";
import { workingWords } from "../src/renderer/agents/index.ts";
import { dayOfMoment, timeWords } from "../src/renderer/lists/words.ts";
import { finishedByWords } from "../src/renderer/trail/finished.ts";
import { pastInSentence, pastWords } from "../src/renderer/trail/words.ts";
import type { Detail, SessionRecord } from "../src/window/contract.ts";
import { scratchStore, window } from "./helpers/store-setup.ts";

const at = (...parts: [number, number, number, number, number]) => new Date(...parts).toISOString();

test("the Mac's day: the command line's and the window's, one minute before and after midnight", () => {
  assert.equal(localDay(new Date(2026, 10, 12, 23, 59)), "2026-11-12");
  assert.equal(localDay(new Date(2026, 0, 5, 0, 0)), "2026-01-05");
  assert.equal(dayOfMoment(at(2026, 10, 12, 23, 59)), "2026-11-12");
  assert.equal(dayOfMoment(at(2026, 10, 13, 0, 1)), "2026-11-13");
});

test("a moment as the command line and a started agent's first message write it: 2026-11-12 09:03", (t) => {
  assert.equal(localTime(at(2026, 10, 12, 9, 3)), "2026-11-12 09:03");
  assert.equal(localTime(at(2026, 0, 5, 23, 59)), "2026-01-05 23:59");
  assert.equal(localTime("not a moment"), "not a moment", "what isn't a moment is shown as it is");

  const { store } = scratchStore(t);
  const { id } = store.addTask(window, { title: "Sort the receipts" });
  store.addTrailLine(window, id, "Started on the pile.");
  const { session } = store.startSession(window, id, "writer");
  const trail = store.trail(window, id).map((line, i) => ({ ...line, at: i === 0 ? "not a moment" : at(2026, 10, 12, 9, 3) }));
  const message = firstMessage(store.getTask(window, id), trail, session).split("\n");
  const head = message.findIndex((line) => line.startsWith("Its trail"));
  assert.ok(head > 0, "the message has its trail");
  const sent = message.slice(head + 1).filter((line) => line.startsWith("- "));
  assert.equal(sent.length, trail.length, "a line for each of the trail's");
  assert.ok(sent[0]!.startsWith("- not a moment, "), sent[0]);
  assert.ok(sent.slice(1).every((line) => line.startsWith("- 2026-11-12 09:03, ")), sent.join("\n"));
});

test("today and yesterday in a sentence: lowered, and a date left as it is", () => {
  const now = new Date(2026, 10, 12, 15, 0);
  const today = at(2026, 10, 12, 9, 14);
  const yesterday = at(2026, 10, 11, 19, 55);
  const older = at(2026, 10, 2, 7, 5);
  const finished = (finishedAt: string) =>
    finishedByWords({ task: { status: "done", finishedAt, finishedBy: { kind: "started session", via: "connector", sessionId: 1, agent: "writer", attended: true } }, trail: [] } as unknown as Detail, now);
  assert.equal(finished(today), `Writer finished it today, ${timeWords(today)}`);
  assert.equal(finished(yesterday), `Writer finished it yesterday, ${timeWords(yesterday)}`);
  assert.equal(finished(older), `Writer finished it ${pastWords(older, now)}`);
  assert.match(finished(older)!, /finished it [A-Z][a-z]{2} 2, /, "a date keeps its capital");

  // The one helper the four places use (the details' facts and the waiting box draw with it too).
  assert.equal(pastInSentence(today, now), `today, ${timeWords(today)}`);
  assert.equal(pastInSentence(older, now), pastWords(older, now));
  assert.equal(pastInSentence("not a moment", now), "");

  const working = (startedAt: string) => workingWords({ agent: "writer", attended: false, startedAt } as SessionRecord, now);
  assert.equal(working(today), `Writer is working on it now, with nobody watching, since today, ${timeWords(today)}.`);
  assert.equal(working(yesterday), `Writer is working on it now, with nobody watching, since yesterday, ${timeWords(yesterday)}.`);
});

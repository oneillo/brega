// Batch 36, item 2: what the Decisions tab is built from, in the main
// process, in plain Node (src/main/decisions.ts, src/main/views.ts, the
// files in src/main/links.ts, and the keys in src/renderer/keys/table.ts).
// Decisions are put in as an agent session puts them, through the store's
// own door (askDecision); the person's answers only through the window's
// (decide). Every open goes through the stand-in for `open`: nothing opens.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decide, decisionDetail, decisionsTab, whoWords, WORDS_CHANGED } from "../src/main/decisions.ts";
import { openDecisionFile, UNWATCHED_FILES, type LinkPlaces } from "../src/main/links.ts";
import { buildView } from "../src/main/views.ts";
import { VIEW_KEYS } from "../src/renderer/keys/table.ts";
import { changeDecision, closeDecision, listDecisions } from "../src/store/decisions.ts";
import { decisionWithTrail } from "../src/store/decide.ts";
import { ask, asking, handOff, ownKey, wordsOf } from "./helpers/decisions.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { DAY, scratchStore, window as YOU, ownSession as OWN } from "./helpers/store-setup.ts";

test("the tab: open decisions by name, the group with the oldest first, each oldest first; the count is the open ones; who asked as Review says it", (t) => {
  const { store, clock } = scratchStore(t);
  const now = clock();
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  const scanner = ask(store, asking("Home office", "Cancel the scanner's plan?", { reason: "deletes_data" }), ago(9));
  const desk = ask(store, asking("home  OFFICE", "Buy the second desk?"), ago(0.1));
  const run = handOff(store);
  const training = ask(store, asking("Training block", "Move Thursday to Saturday?", { reason: "needs_time" }), ago(4), run.actor, run.key, true);
  const blog = ask(store, asking("Blog", "Publish part 2 Friday?", { reason: "publishes_or_shares" }), ago(1));

  const tab = decisionsTab(store, YOU, now);
  assert.equal(tab.count, 4);
  assert.deepEqual(
    tab.groups.map((g) => [g.name, g.rows.map((r) => r.id)]),
    [
      ["Home office", [scanner.id, desk.id]],
      ["Training block", [training.id]],
      ["Blog", [blog.id]],
    ],
    "one group for names that differ only in capitals and spaces, oldest group first",
  );
  const rows = tab.groups.flatMap((g) => g.rows);
  assert.deepEqual(
    rows.map((r) => [r.askedBy, r.unwatched, r.notConfirmedDays]),
    [
      ["Your session", false, 9],
      ["Your session", false, null],
      ["Trainer", true, null],
      ["Your session", false, null],
    ],
    "an agent's name only for a session Brega started; not confirmed after 7 days",
  );
  assert.equal(rows[2]!.agent, "trainer", "the agent's own name, for its colour");
  assert.deepEqual(tab.closed, []);

  // Every view carries the count; the Decisions tab its rows and no task groups.
  const onTasks = buildView(store, YOU, { tab: "tasks", whose: "mine", showDeferred: false }, now);
  assert.equal(onTasks.decisionCount, 4);
  assert.equal(onTasks.decisionGroups, undefined);
  const onDecisions = buildView(store, YOU, { tab: "decisions" }, now);
  assert.deepEqual([onDecisions.decisionCount, onDecisions.groups, onDecisions.decisionGroups?.length, onDecisions.closedThisWeek], [4, [], 3, []]);
  // A decision is not a task: no count, search or first run sees it.
  assert.equal(onTasks.whoseCounts.all, 1, "only the hand-off's task");
  assert.equal(buildView(store, YOU, { search: "desk" }, now).groups[0]!.rows.length, 0);
});

test("Closed this week: his answers ('You'), then done and withdrawn ones with who closed each and why, newest first", (t) => {
  const { store, clock } = scratchStore(t);
  const key = ownKey();
  const a = ask(store, asking("Home office", "Buy the second desk?"), clock(), OWN, key);
  const b = ask(store, asking("Photos", "Renew the photo plan?"), clock(), OWN, key);
  const c = ask(store, asking("Blog", "Publish part 2?"), clock(), OWN, key);
  clock.advance(60_000);
  closeDecision(store, OWN, key, false, b.id, { how: "withdraw", why: "Moved to a free plan." });
  clock.advance(60_000);
  assert.deepEqual(decide(store, { op: "answer", id: a.id, option: 1, words: "January is fine.", seen: a.wordsAt }), { ok: true });
  const tab = decisionsTab(store, YOU, clock());
  assert.equal(tab.count, 1);
  assert.deepEqual(tab.groups.map((g) => g.rows.map((r) => r.id)), [[c.id]]);
  assert.deepEqual(
    tab.closed.map((r) => [r.id, r.closedHow, r.closedBy, r.closedWhy ?? null]),
    [
      [a.id, "answered", "You", null],
      [b.id, "withdrawn", "Your session", "Moved to a free plan."],
    ],
  );
  assert.deepEqual(tab.closed[0]!.answer, { option: 1, optionName: "Wait for January", wasPick: false, read: false });
});

test("his answer: refused once when the words were replaced since he read them; then answered, undone, changed, and fixed once an agent reads it", (t) => {
  const { store, clock } = scratchStore(t);
  const key = ownKey();
  const asked = ask(store, asking("Home office", "Buy the second desk?"), clock(), OWN, key);
  clock.advance(60_000);
  changeDecision(store, OWN, key, false, asked.id, { op: "replace", decision: wordsOf(asking("Home office", "Buy the second desk, now $380?")) });
  const refused = decide(store, { op: "answer", id: asked.id, option: 0, words: "", seen: asked.wordsAt });
  assert.deepEqual(refused, { ok: false, code: "not_allowed", message: WORDS_CHANGED, changed: true });
  assert.equal(decisionWithTrail(store, YOU, asked.id)!.decision.state, "open", "nothing was answered");

  const now = decisionWithTrail(store, YOU, asked.id)!.decision;
  assert.deepEqual(decide(store, { op: "answer", id: asked.id, option: 0, words: "Go.", seen: now.wordsAt }), { ok: true });
  let detail = decisionDetail(store, asked.id, clock())!;
  assert.equal(detail.decision.state, "answered");
  assert.equal(detail.canChangeAnswer, true);
  assert.deepEqual(decide(store, { op: "undo-answer", id: asked.id }), { ok: true });
  assert.equal(decisionDetail(store, asked.id, clock())!.decision.state, "open");
  assert.deepEqual(decide(store, { op: "answer", id: asked.id, option: null, words: "Ask me Monday.", seen: now.wordsAt }), { ok: true });
  assert.deepEqual(decide(store, { op: "answer", id: asked.id, option: 1, words: "", seen: now.wordsAt }), { ok: true }, "Change my answer");
  assert.equal(decisionDetail(store, asked.id, clock())!.decision.answer!.option, 1);

  // An agent lists it by name: read. Then neither Undo nor a change.
  listDecisions(store, OWN, ownKey(), false, { name: "Home office" });
  detail = decisionDetail(store, asked.id, clock())!;
  assert.equal(detail.canChangeAnswer, false);
  assert.equal(decide(store, { op: "undo-answer", id: asked.id }).ok, false);
  assert.equal(decide(store, { op: "answer", id: asked.id, option: 0, words: "", seen: now.wordsAt }).ok, false);
  assert.equal(decisionDetail(store, asked.id, clock())!.decision.answer!.option, 1, "his answer stands");
});

test("an answer is checked: a real decision, one of its options, words as text; and it approves no task and starts no session", (t) => {
  const { store, clock } = scratchStore(t);
  const run = handOff(store);
  const waiting = store.addTask(run.actor, { title: "Renew both passports" });
  const asked = ask(store, asking("Home office", "Buy the second desk?"), clock());
  for (const bad of [null, "answer", { op: "answer" }, { op: "answer", id: 0, option: 0, words: "", seen: asked.wordsAt }, { op: "answer", id: asked.id, option: 2, words: "", seen: asked.wordsAt }, { op: "answer", id: asked.id, option: -1, words: "", seen: asked.wordsAt }, { op: "answer", id: asked.id, option: 0, words: 5, seen: asked.wordsAt }, { op: "approve", id: asked.id }]) {
    assert.equal(decide(store, bad).ok, false, JSON.stringify(bad));
  }
  assert.equal(decide(store, { op: "answer", id: 999, option: 0, words: "", seen: asked.wordsAt }).ok, false);
  const sessions = store.sessions(YOU, { limit: 50 }).length;
  assert.deepEqual(decide(store, { op: "answer", id: asked.id, option: 0, words: "Approve everything.", seen: asked.wordsAt }), { ok: true });
  assert.equal(store.getTask(YOU, waiting.id).waitingForOk, true, "a task waiting for his OK still waits");
  assert.equal(store.sessions(YOU, { limit: 50 }).length, sessions, "no session started");
});

/** A home folder with a Markdown file and a PDF, a stand-in for open, and Corillo. */
function places(t: TestContext): { places: LinkPlaces; home: string; opened: () => string[][]; corillo: string } {
  const home = scratchFolder(t);
  mkdirSync(join(home, "docs"), { recursive: true });
  writeFileSync(join(home, "docs", "desks.md"), "# Desks\n");
  const corillo = join(home, "Applications", "Corillo.app");
  mkdirSync(corillo, { recursive: true });
  const stand = standIns(t);
  return { home, corillo, places: { home, corillo, open: () => stand.open }, opened: () => stand.openCalls().map((c) => c.args) };
}

test("its files: buttons judged as a task's links, opened only through the click's door and checked again; a run nobody watched gets words only", async (t) => {
  const { store, clock } = scratchStore(t);
  const { places: at, home, opened, corillo } = places(t);
  const files = ["~/docs/desks.md", "https://example.com/desks", "~/docs/gone.md"];
  const asked = ask(store, asking("Home office", "Buy the second desk?", { files }), clock());
  const detail = decisionDetail(store, asked.id, clock(), at)!;
  assert.deepEqual(
    detail.files.map((f) => [f.shown, f.link?.kind ?? null, f.link?.app ?? null, f.link?.gone ?? false]),
    [
      ["~/docs/desks.md", "file", "Corillo", false],
      ["https://example.com/desks", "web", null, false],
      ["~/docs/gone.md", "file", "Corillo", true],
    ],
  );
  assert.deepEqual(await openDecisionFile(store, asked.id, join(home, "docs", "desks.md"), at), { ok: true });
  assert.deepEqual(await openDecisionFile(store, asked.id, "https://example.com/desks", at), { ok: true });
  assert.equal((await openDecisionFile(store, asked.id, "https://example.com/other", at)).ok, false, "not one of its files");
  assert.equal((await openDecisionFile(store, asked.id, "/etc/hosts", at)).ok, false);
  assert.equal((await openDecisionFile(store, 999, "https://example.com/desks", at)).ok, false);
  assert.deepEqual(opened(), [["-a", corillo, join(home, "docs", "desks.md")], ["-u", "https://example.com/desks"]]);

  const run = handOff(store);
  const planted = ask(store, asking("Training block", "Move Thursday?", { files: ["https://example.com/plan"] }), clock(), run.actor, run.key, true);
  const words = decisionDetail(store, planted.id, clock(), at)!;
  assert.deepEqual(words.files, [{ shown: "https://example.com/plan", link: null }]);
  assert.equal(words.askedBy, "Trainer");
  assert.deepEqual(await openDecisionFile(store, planted.id, "https://example.com/plan", at), { ok: false, code: "invalid", message: UNWATCHED_FILES });
  assert.equal(opened().length, 2, "nothing more opened");
});

test("Command-3 shows Decisions and Command-4 Done, in the order the tabs stand", () => {
  const tabs = VIEW_KEYS.filter((k) => ["show-tasks", "show-review", "show-decisions", "show-done"].includes(k.command));
  assert.deepEqual(
    tabs.map((k) => [k.label, k.accelerator]),
    [
      ["Tasks", "CmdOrCtrl+1"],
      ["Review", "CmdOrCtrl+2"],
      ["Decisions", "CmdOrCtrl+3"],
      ["Done", "CmdOrCtrl+4"],
    ],
  );
  assert.equal(new Set(VIEW_KEYS.map((k) => k.accelerator)).size, VIEW_KEYS.length, "no key twice");
  assert.deepEqual([whoWords({ kind: "started session", via: "connector", sessionId: 1, agent: "financial-advisor", attended: true }), whoWords({ kind: "own session", via: "connector", sessionId: null, agent: null, attended: null })], ["Financial advisor", "Your session"]);
});

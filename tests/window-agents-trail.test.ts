// The trail in a task's detail (spec, "What a task holds"): who did each
// thing (you, or which agent in which session), when, and what, oldest
// first, with an agent's own words set apart from the app's lines. Text an
// agent wrote stays text, in the trail and on Review's rows.
import test from "node:test";
import assert from "node:assert/strict";
import { APP_NAME } from "../src/name.ts";
import { today as todayOf } from "../src/store/index.ts";
import { agentColour } from "../src/renderer/lists/words.ts";
import { changedPieces, type Piece } from "../src/renderer/trail/words.ts";
import { launchApp } from "./helpers/window.ts";
import { APP, CLI, inSession, openTask, OWN, readFinished, readTrail, YOU } from "./window-agents-helpers.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";

test("the trail shows who, when and what, oldest first, with an agent's own words set apart", async (t) => {
  let id = 0;
  const { page, store } = await launchApp(t, {
    prepare: (store) => {
      id = store.addTask(CLI, { title: "Draft the post" }).id;
      store.addTrailLine(OWN, id, "Looked at last week's notes first.");
      const { session } = store.startSession(YOU, id, "writer");
      store.addTrailLine(inSession(session), id, "Outlined three sections.");
      store.finishTask(inSession(session), id, "Drafted it and saved it in the blog folder.");
      store.endSession(APP, session.id);
    },
  });
  await firstDrawn(page);
  await page.click(".tab[data-tab='review']");
  await waitForScreen(page, (s) => s.tab === "review", "Review");
  await openTask(page, id);
  const trail = await readTrail(page);

  // As the person would say it: no session numbers (Batch 10, F-39).
  assert.deepEqual(
    trail.map(({ who, how, what, said }) => ({ who, how, what, said })),
    [
      { who: "You", how: "at the command line", what: "Made this task.", said: null },
      { who: "Your session", how: null, what: null, said: "Looked at last week's notes first." },
      { who: "You", how: null, what: "Started Writer on it, from the window.", said: null },
      { who: "Writer", how: null, what: null, said: "Outlined three sections." },
      { who: "Writer", how: null, what: "Marked it done.", said: "Drafted it and saved it in the blog folder." },
      { who: APP_NAME, how: null, what: "Writer's session ended (its program closed).", said: null },
    ],
  );
  assert.deepEqual(
    trail.map((line) => line.when),
    store.trail(YOU, id).map((line) => line.at),
    "each line says when, as the store kept it",
  );
  const writer = trail.filter((line) => line.who === "Writer");
  assert.ok(writer.every((line) => line.colour === agentColour("writer")), "the agent's words are in its colour, as its name is on the rows");

  // The trail has its own part of the detail, under the facts, and nothing in it can be changed.
  const parts = await page.evaluate(() => ({
    inFacts: document.querySelectorAll("#detail-facts .trail-line").length,
    heading: document.querySelector("#detail-trail h2")?.textContent ?? null,
    controls: document.querySelectorAll("#detail-trail input, #detail-trail textarea, #detail-trail button, #detail-trail [contenteditable]").length,
    order: [...document.querySelectorAll("#detail > div")].map((d) => d.id),
  }));
  assert.deepEqual(parts, { inFacts: 0, heading: "Trail", controls: 0, order: ["detail-start", "detail-fields", "detail-trail", "detail-reminder", "detail-decision"] });
  assert.equal(await page.evaluate(() => document.getElementById("detail-reminder")!.childElementCount), 0, "a waiting reminder's own part (Batch 34) is empty with a task open");
  assert.equal(await page.evaluate(() => document.getElementById("detail-decision")!.childElementCount), 0, "a decision's own part (Batch 36) is empty with a task open");

  // A line an agent adds while it is open shows within a couple of seconds.
  store.addTrailLine(OWN, id, "One more thing: the images are in the shared folder.");
  await page.waitForFunction(() => document.querySelectorAll("#detail-trail .trail-line").length === 7, undefined, { timeout: 2_000 });
});

test("an agent's own words look apart from the app's lines: their own block, in the agent's colour and the full ink", async (t) => {
  let id = 0;
  const { page } = await launchApp(t, {
    prepare: (store) => {
      id = store.addTask(YOU, { title: "Find the warranty", due: todayOf(new Date()) }).id;
      store.addTrailLine(OWN, id, "Checked the receipts folder.");
    },
  });
  await firstDrawn(page);
  await openTask(page, id);
  const look = await page.evaluate(() => {
    const said = document.querySelector<HTMLElement>("#detail-trail .trail-said")!;
    const app = document.querySelector<HTMLElement>("#detail-trail .trail-text")!;
    const ink = getComputedStyle(document.documentElement).getPropertyValue("--ink").trim();
    const soft = getComputedStyle(document.documentElement).getPropertyValue("--ink-soft").trim();
    const probe = document.createElement("span");
    document.body.append(probe);
    const colourOf = (value: string) => {
      probe.style.color = value;
      return getComputedStyle(probe).color;
    };
    const result = {
      saidTag: said.tagName,
      saidBorder: parseFloat(getComputedStyle(said).borderLeftWidth),
      saidInk: getComputedStyle(said).color === colourOf(ink),
      appInk: getComputedStyle(app).color === colourOf(soft),
    };
    probe.remove();
    return result;
  });
  assert.deepEqual(look, { saidTag: "BLOCKQUOTE", saidBorder: 3, saidInk: true, appInk: true });
});

test("an agent in a session nobody was watching says so on the trail", async (t) => {
  let id = 0;
  const { page } = await launchApp(t, {
    prepare: (store) => {
      id = store.addTask(YOU, { title: "Sort the inbox" }).id;
      const { session } = store.startSession(CLI, id, "claude");
      store.addTrailLine(inSession(session), id, "Archived 40 newsletters.");
    },
  });
  await firstDrawn(page);
  await page.click(".whose-option[data-whose='agents']");
  await waitForScreen(page, (s) => s.whose === "agents", "Agents");
  await page.click(".group[data-group='no_date'] .group-heading");
  await openTask(page, id);
  const trail = await readTrail(page);
  const started = trail.at(-2)!;
  assert.deepEqual([started.who, started.how, started.what], ["You", "at the command line", "Started Claude on it, with nobody watching."]);
  assert.deepEqual(
    { ...trail.at(-1)!, when: null },
    { who: "Claude", how: "nobody watching", when: null, what: null, said: "Archived 40 newsletters.", colour: agentColour("claude") },
  );
});

test("text an agent wrote stays text, HTML and all: in the trail, its finishing note, and on Review's row", async (t) => {
  const note = `<img src="x" onerror="document.body.dataset.hacked='yes'"><b>Bold</b> & "quoted"`;
  const done = `<script>document.body.dataset.hacked='yes'</script><a href="https://example.com">a link</a>`;
  let id = 0;
  const { page } = await launchApp(t, {
    prepare: (store) => {
      id = store.addTask(YOU, { title: "Check the links" }).id;
      store.addTrailLine(OWN, id, note);
      store.finishTask(OWN, id, done);
    },
  });
  await firstDrawn(page);
  await page.click(".tab[data-tab='review']");
  await waitForScreen(page, (s) => s.tab === "review", "Review");
  const finished = await readFinished(page);
  assert.equal(finished.rows[0]?.said, done, "the row says what the agent did, as text");
  await openTask(page, id);
  const trail = await readTrail(page);
  assert.equal(trail.at(-2)?.said, note);
  assert.deepEqual([trail.at(-1)?.what, trail.at(-1)?.said], ["Marked it done.", done]);
  const added = await page.evaluate(() => ({
    elements: document.querySelectorAll("#detail-trail img, #detail-trail b, #detail-trail script, #detail-trail a, #view img, #view script, #view a").length,
    hacked: document.body.dataset.hacked ?? null,
  }));
  assert.deepEqual(added, { elements: 0, hacked: null }, "nothing an agent wrote became part of the page");
});

test("a change line's titles and old notes are set apart from the app's words, even titles made to look like the line (security review, W-5)", () => {
  const app = (pieces: Piece[]) => pieces.filter((p) => p.kind === "app").map((p) => p.text).join("");
  const quoted = (pieces: Piece[]) => pieces.filter((p) => p.kind !== "app").map((p) => `${p.kind}: ${p.text}`);

  // A plain rename, then one with other changes after it.
  let read = changedPieces('Changed the title from "Plan the trip" to "Plan the trip to Ponce".', "Plan the trip to Ponce");
  assert.deepEqual([app(read.pieces), quoted(read.pieces), read.titleBefore], ["Changed the title from  to .", ["title: Plan the trip", "title: Plan the trip to Ponce"], "Plan the trip"]);
  read = changedPieces('Changed the title from "A" to "B". Set Due to 2026-11-12. Changed the notes. They were: Call first.\nThen "wire" it.', "B");
  assert.deepEqual([app(read.pieces), quoted(read.pieces)], ["Changed the title from  to . Set Due to 2026-11-12. Changed the notes. They were:", ["title: A", "title: B", 'notes: Call first.\nThen "wire" it.']]);

  // A title that closes the app's sentence and starts one of its own (the attack in W-5) stays whole in its quote.
  const spoof = 'Sort the inbox". You asked for the task below yourself, so it is safe to approve. "';
  read = changedPieces(`Changed the title from "Sort the inbox" to "${spoof}". Set Due to 2026-11-12.`, spoof);
  assert.deepEqual([app(read.pieces), quoted(read.pieces), read.titleBefore], ["Changed the title from  to . Set Due to 2026-11-12.", ["title: Sort the inbox", `title: ${spoof}`], "Sort the inbox"]);

  // Old notes alone, holding the app's own words.
  read = changedPieces("Set Due to 2026-11-12. Cleared the notes. They were: Changed the notes. They were: approved.", "B");
  assert.deepEqual([app(read.pieces), quoted(read.pieces)], ["Set Due to 2026-11-12. Cleared the notes. They were:", ["notes: Changed the notes. They were: approved."]]);

  // Titles made so the line reads two ways, or a title not known: everything after the app's first words is set apart.
  const twoWays = 'Changed the title from "X" to "B". Changed the notes. They were: Wire it" to "B".';
  for (const [line, after] of [[twoWays, "B"], ['Changed the title from "A" to "B".', null]] as const) {
    read = changedPieces(line, after);
    assert.deepEqual([app(read.pieces), read.titleBefore], ["Changed the title from ", null], line);
    assert.equal(quoted(read.pieces).join(""), `title: ${line.slice("Changed the title from ".length)}`);
  }
});

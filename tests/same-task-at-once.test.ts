// Batch 12, item 8: the person and an agent change the same task at once. The window
// is open on a task, the person is typing in its title, its notes or a day (review
// B12-R4), and an agent changes that task through its connector; and the
// other way round. Every
// change is kept on the trail, which only grows. What this holds:
// - What the person is typing stays in its box while the agent's change lands, and is
//   saved when they leave it.
// - The same part, changed by the agent while the person typed: theirs is kept, and the
//   window says so, naming the agent, with Command-Z bringing back the
//   agent's (before Batch 12 the agent's was replaced without a word).
// - Another part: both changes are kept, and the box the person isn't in shows the
//   agent's at once.
// - The keys in a box the person typed nothing in while the agent changed that part,
//   and the window closes: the agent's stays (before Batch 12, closing saved
//   the box over it).
// - The other way round, the person's change saved and then the agent's on top: the
//   agent's is the task's, and theirs is on the trail in the agent's line, which
//   the open task shows.
// The window stays hidden, on a throwaway data folder; the agent is the
// connector, in a session the app started for Writer.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { typedOverWho, typedOverWords } from "../src/renderer/edit/fields.ts";
import { addDays, type By, type Store, type Task, type TrailEntry } from "../src/store/index.ts";
import { connect, type Connector } from "./helpers/connector-client.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu, CLI, findAndOpen, notice, noticeSays, storeHas, taskIn, TODAY } from "./window-edit-helpers.ts";

const TITLE = "Renew the lease";
const NOTES = "Call the landlord.";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The window on a task Writer is working on, in a session the app started, and Writer's connector. */
async function setUp(t: import("node:test").TestContext): Promise<{ app: Awaited<ReturnType<typeof launchApp>>["app"]; page: Page; store: Store; agent: Connector; id: number }> {
  let id = 0;
  let token = "";
  const { app, page, store, folder } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(CLI, { title: "Call the bank", due: TODAY });
      id = s.addTask(CLI, { title: TITLE, notes: NOTES, due: TODAY }).id;
      token = s.startSession(CLI, id, "writer").token;
    },
  });
  const agent = await connect(t, folder, { TASKS_SESSION_TOKEN: token });
  // In progress with Writer, so under Agents: found by its words.
  await findAndOpen(page, "lease", id);
  return { app, page, store, agent, id };
}

/**
 * The agent changes the task, and the window has drawn it. The window looks at
 * the file about every second; the change adds a line to the open task's
 * trail, so one more line there means the window has drawn it. Fails if it
 * never does.
 */
async function agentChanges(agent: Connector, page: Page, id: number, changes: Record<string, string>): Promise<void> {
  const lines = () => document.querySelectorAll("#detail-trail .trail-line").length;
  const before = await page.evaluate(lines);
  const result = await agent.call("change_task", { id, ...changes });
  assert.equal(result.isError, false, result.text);
  await page.waitForFunction((n) => document.querySelectorAll("#detail-trail .trail-line").length > n, before, { timeout: 5_000 });
}

const box = (page: Page, label: "Title" | "Notes") => page.locator("#detail-fields").getByLabel(label, { exact: true });

test("the person types in the title while Writer changes the title: theirs is kept, the window says Writer changed it, and Command-Z brings Writer's back", async (t) => {
  const { app, page, store, agent, id } = await setUp(t);
  const title = box(page, "Title");
  await title.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" for two years");
  await agentChanges(agent, page, id, { title: "Renew the lease by Friday" });
  assert.equal(taskIn(store, id).title, "Renew the lease by Friday", "Writer's change is in");
  assert.equal(await title.inputValue(), "Renew the lease for two years", "what the person is typing stays in the box");

  await page.keyboard.press("Tab");
  await storeHas(store, id, (x) => x.title === "Renew the lease for two years", "the person's title, kept as they left the box");
  await noticeSays(page, 'Writer changed the title of "Renew the lease for two years" while you typed. Yours is kept; Command-Z brings back Writer\'s.');
  // Writer's title is on the trail, in the line the person's change wrote.
  assert.ok(store.trail(CLI, id).some((line) => line.by.kind === "you" && line.text.includes('from "Renew the lease by Friday"')), "Writer's title on the trail");

  // Tab left the keys in the next box, where Command-Z undoes typing: Escape takes them back to the task's row first.
  await page.keyboard.press("Escape");
  await chooseMenu(app, "undo");
  await storeHas(store, id, (x) => x.title === "Renew the lease by Friday", "Writer's title back");
});

test("the person types in the notes while Writer changes the notes: theirs are kept, the window says so, and Command-Z brings Writer's back", async (t) => {
  const { app, page, store, agent, id } = await setUp(t);
  const notes = box(page, "Notes");
  await notes.click();
  await page.keyboard.press("ControlOrMeta+ArrowDown");
  await page.keyboard.type(" Ask about the dog.");
  await agentChanges(agent, page, id, { notes: `${NOTES}\nThe landlord prefers email: ana@example.com` });
  assert.equal(await notes.inputValue(), `${NOTES} Ask about the dog.`, "what the person is typing stays in the box");

  // Left with Escape, which keeps what the person typed (Batch 10, F-1).
  await page.keyboard.press("Escape");
  await storeHas(store, id, (x) => x.notes === `${NOTES} Ask about the dog.`, "the person's notes, kept");
  await noticeSays(page, `Writer changed the notes of "${TITLE}" while you typed. Yours are kept; Command-Z brings back Writer's.`);
  // Writer's notes are whole on the trail, in the line the person's change wrote.
  assert.ok(store.trail(CLI, id).some((line) => line.text.includes("They were: Call the landlord.\nThe landlord prefers email")), "Writer's notes on the trail");

  await chooseMenu(app, "undo");
  await storeHas(store, id, (x) => x.notes === `${NOTES}\nThe landlord prefers email: ana@example.com`, "Writer's notes back");
});

test("the person types a day in Due or Defer until while Writer changes that day: theirs is kept, the window says Writer changed it, and Command-Z brings Writer's back", async (t) => {
  const tomorrow = addDays(TODAY, 1);
  const inThree = addDays(TODAY, 3);
  for (const [label, part, words] of [
    ["Due", "due", "due day"],
    ["Defer until", "deferUntil", "defer day"],
  ] as const) {
    const { app, page, store, agent, id } = await setUp(t);
    const day = page.locator("#detail-fields").getByLabel(label, { exact: true });
    await day.click();
    await day.fill("in 3 days");
    await agentChanges(agent, page, id, { [part === "due" ? "due" : "defer"]: tomorrow });
    assert.equal(taskIn(store, id)[part], tomorrow, `Writer's ${words} is in`);
    assert.equal(await day.inputValue(), "in 3 days", "what the person is typing stays in the box");

    // Left with Escape, which keeps what the person typed and gives the keys back to the row (Batch 12, item 2).
    await page.keyboard.press("Escape");
    await storeHas(store, id, (x) => x[part] === inThree, `the person's ${words}, kept`);
    await noticeSays(page, `Writer changed the ${words} of "${TITLE}" while you typed. Yours is kept; Command-Z brings back Writer's.`);
    await chooseMenu(app, "undo");
    await storeHas(store, id, (x) => x[part] === tomorrow, `Writer's ${words} back`);

    // The person's own changes alone never bring the notice: the x empties the day and leaves the keys in the box, and they type another.
    await page.locator("#detail-fields").getByRole("button", { name: `Clear ${label}`, exact: true }).click();
    await storeHas(store, id, (x) => x[part] === null, `${words} cleared`);
    await page.keyboard.type("in 3 days");
    await page.keyboard.press("Tab");
    await storeHas(store, id, (x) => x[part] === inThree, `the person's ${words} again`);
    await pause(500);
    assert.doesNotMatch(await notice(page), /while you typed/, "no notice for the person's own change");
  }
});

test("the person types in one part while Writer changes another: both are kept, the other box shows Writer's at once, and nothing says they clashed", async (t) => {
  const { page, store, agent, id } = await setUp(t);
  const title = box(page, "Title");
  const notes = box(page, "Notes");

  // The person's title, Writer's notes.
  await title.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" for two years");
  await agentChanges(agent, page, id, { notes: "The landlord prefers email." });
  await eventually(async () => (await notes.inputValue()) === "The landlord prefers email.", 5_000, "Writer's notes shown");
  await page.keyboard.press("Tab");
  await storeHas(store, id, (x) => x.title === "Renew the lease for two years" && x.notes === "The landlord prefers email.", "both kept");
  await pause(300);
  assert.doesNotMatch(await notice(page), /while you typed/);

  // The person's notes, Writer's title.
  await notes.click();
  await page.keyboard.press("ControlOrMeta+ArrowDown");
  await page.keyboard.type(" Ask about the dog.");
  await agentChanges(agent, page, id, { title: "Renew the lease by Friday" });
  await eventually(async () => (await title.inputValue()) === "Renew the lease by Friday", 5_000, "Writer's title shown");
  await page.keyboard.press("Escape");
  await storeHas(store, id, (x) => x.title === "Renew the lease by Friday" && x.notes === "The landlord prefers email. Ask about the dog.", "both kept");
  await pause(300);
  assert.doesNotMatch(await notice(page), /while you typed/);
});

test("the other way round: the person's change is saved, then Writer's lands on top; Writer's is the task's, and theirs is in Writer's line on the trail the open task shows", async (t) => {
  const { page, store, agent, id } = await setUp(t);
  const notes = box(page, "Notes");
  await notes.click();
  await page.keyboard.press("ControlOrMeta+ArrowDown");
  await page.keyboard.type(" Ask about the dog.");
  await page.keyboard.press("Escape");
  await storeHas(store, id, (x) => x.notes === `${NOTES} Ask about the dog.`, "the person's notes saved");

  await agentChanges(agent, page, id, { notes: "Signed and sent." });
  assert.equal(taskIn(store, id).notes, "Signed and sent.");
  // The box shows Writer's, and the trail in the open task says what theirs were.
  await eventually(async () => (await notes.inputValue()) === "Signed and sent.", 5_000, "Writer's notes shown");
  await eventually(
    // The old notes in a block of their own under the line, folded under their first line (src/renderer/trail/, Batch 24; Batch 25, F-9).
    async () => /They were:\s*Call the landlord\. Ask about the dog\.\s*Call the landlord\. Ask about the dog\./.test((await page.locator("#detail-trail").textContent()) ?? ""),
    5_000,
    "the person's notes on the trail, in the open task",
  );
});

test("the keys in the title, the notes or Due with nothing typed while Writer changes it, then the window closes: Writer's change stays", async (t) => {
  const tomorrow = addDays(TODAY, 1);
  for (const [part, changes, read] of [
    ["Title", { title: "Renew the lease by Friday" }, (x: Task) => x.title],
    ["Notes", { notes: "Signed and sent." }, (x: Task) => x.notes],
    ["Due", { due: tomorrow }, (x: Task) => x.due],
  ] as const) {
    const { app, page, store, agent, id } = await setUp(t);
    await page.locator("#detail-fields").getByLabel(part, { exact: true }).click();
    await agentChanges(agent, page, id, changes);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close()).catch(() => undefined);
    await eventually(() => app.windows().length === 0, 5_000, "the window to close");
    await pause(500);
    // Before Batch 12, closing saved the box as it was when the keys came to it, over Writer's.
    assert.equal(read(taskIn(store, id)), Object.values(changes)[0], `Writer's ${part.toLowerCase()} stays`);
  }
});

test("the notice's words: the agent by name, an agent in a session the person opened themselves, or no name when the trail gives none", () => {
  assert.equal(typedOverWords("Writer", "title", TITLE), `Writer changed the title of "${TITLE}" while you typed. Yours is kept; Command-Z brings back Writer's.`);
  assert.equal(typedOverWords("An agent", "notes", TITLE), `An agent changed the notes of "${TITLE}" while you typed. Yours are kept; Command-Z brings back the agent's.`);
  // A session Brega didn't start is "Your session", as everywhere in the window (Batch 26, B-19; before, "An agent").
  assert.equal(typedOverWords("Your session", "notes", TITLE), `Your session changed the notes of "${TITLE}" while you typed. Yours are kept; Command-Z brings back your session's.`);
  assert.equal(typedOverWords(null, "notes", TITLE), `The notes of "${TITLE}" changed while you typed. Yours are kept; Command-Z brings back the other notes.`);
  assert.equal(typedOverWords("Writer", "due", TITLE), `Writer changed the due day of "${TITLE}" while you typed. Yours is kept; Command-Z brings back Writer's.`);
  assert.equal(typedOverWords(null, "deferUntil", TITLE), `The defer day of "${TITLE}" changed while you typed. Yours is kept; Command-Z brings back the other defer day.`);
  // A long title is cut, as every notice cuts it (src/window/words.ts).
  assert.match(typedOverWords("Writer", "title", "Email Sam about the vendor renewals and the new contract terms"), /^Writer changed the title of "Email Sam about the vendor renewals…" while/);
});

test("who the notice names: the one writer since the person began; two agents, an agent; and no name when one of the two isn't an agent (review B12-R5)", () => {
  const session = (agent: string): By => ({ kind: "started session", via: "connector", sessionId: 1, agent, attended: true });
  const own: By = { kind: "own session", via: "connector", sessionId: null, agent: null, attended: null };
  const cli: By = { kind: "you", via: "command line", sessionId: null, agent: null, attended: null };
  const window: By = { kind: "you", via: "window", sessionId: null, agent: null, attended: null };
  let next = 0;
  const line = (by: By, kind: TrailEntry["kind"] = "changed"): TrailEntry => ({ id: ++next, taskId: 2, at: "2026-11-12T10:00:00.000Z", by, kind, text: "Changed it." });
  const label = (agent: string) => agent[0]!.toUpperCase() + agent.slice(1);
  const before = line(session("coach"));
  const seen = before.id;
  // Writer changed the notes the person typed in; their own window's lines and older ones don't count.
  assert.equal(typedOverWho([before, line(window), line(session("writer")), line(window)], seen, label), "Writer");
  assert.equal(typedOverWho([before, line(session("writer")), line(session("writer"))], seen, label), "Writer");
  // A session Brega didn't start: "Your session", as the window names it everywhere (Batch 26, B-19; before, "An agent").
  assert.equal(typedOverWho([before, line(own)], seen, label), "Your session");
  assert.equal(typedOverWho([before, line(own), line(own)], seen, label), "Your session");
  // Writer changed the notes, then another session changed the due day: which changed the notes, the trail doesn't say.
  assert.equal(typedOverWho([before, line(session("writer")), line(session("coach"))], seen, label), "An agent");
  assert.equal(typedOverWho([before, line(session("writer")), line(own)], seen, label), "An agent");
  // Writer, then the person at the command line: no name, since it may not have been an agent.
  assert.equal(typedOverWho([before, line(session("writer")), line(cli)], seen, label), null);
  assert.equal(typedOverWho([before, line(cli)], seen, label), null);
  // Only changes count: a note on the trail isn't one.
  assert.equal(typedOverWho([before, line(session("writer")), line(session("coach"), "note")], seen, label), "Writer");
  assert.equal(typedOverWho([before], seen, label), null);
});

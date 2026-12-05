// The review of Batch 7's agent names (B7-1, B7-2, B7-3 and B7-5), each
// held by a test that failed before its fix:
// - Start's button and list follow the task once a pick from its list is
//   kept, and the guess under Suggested agent gives the agent it names;
// - the tasks command names an agent as the window does where the person reads it,
//   and plainly where a program does;
// - a task kept for an agent this Mac doesn't have says so under Hand-off;
// - the connector, started as the person's own sessions start it, finds their agents
//   in the home folder, with no agents folder named.
// Throwaway data and home folders, stand-ins for rex and claude, a hidden
// window. Never the person's real home, tasks or agents.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Locator, Page } from "playwright-core";
import { storeIn, tasks, tasksJson } from "./helpers/cli-run.ts";
import { setHandoffTimeBehindTheStore } from "./helpers/cli-database.ts";
import { connect, openTestStore, YOU } from "./helpers/connector-client.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { asSession } from "./helpers/store-setup.ts";
import { ELECTRON, eventually, launchApp, ROOT } from "./helpers/window.ts";

/** A day `offset` days from today, as YYYY-MM-DD in the Mac's own time. */
function day(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Open a task's details by clicking its row. */
async function open(page: Page, title: string): Promise<void> {
  await page.locator("main li", { hasText: title }).first().getByText(title, { exact: true }).click();
  await page.getByRole("complementary").getByRole("textbox", { name: "Title" }).waitFor();
}

/** The words of a list's chosen option. */
const chosenIn = (select: Locator) => select.evaluate((s: HTMLSelectElement) => s.selectedOptions[0]?.textContent ?? "");

const GARDEN = "Draft the newsletter about the garden";

test("B7-1: once a pick from Start's list is kept, Start follows Suggested agent as it changes", async (t) => {
  const s = standIns(t);
  const { page, store } = await launchApp(t, { env: s.env(), prepare: (st) => void st.addTask(YOU, { title: GARDEN, due: day(0) }) });
  await open(page, GARDEN);
  const details = page.getByRole("complementary");
  const button = details.getByRole("button", { name: /^Start with/ });
  const startList = details.getByRole("combobox", { name: "Pick another agent" });
  const suggested = details.getByRole("combobox", { name: "Suggested agent", exact: true });
  const says = async (words: string, what: string) => {
    await eventually(async () => (await button.innerText()).trim() === words, 5_000, `${what} (the button says "${(await button.innerText()).trim()}")`);
  };
  await says("Start with Writer", "the button to name the guess");

  // A pick in Start's list is kept on the task, as its suggested agent.
  await startList.selectOption({ label: "Trainer" });
  await eventually(() => store.getTask(YOU, 1).suggestedAgent === "trainer", 5_000, "the pick to be kept");
  await says("Start with Trainer", "the button to name the pick");

  // Suggested agent changes: the button and Start's list follow it, not the older pick.
  await suggested.selectOption({ label: "Money helper" });
  await eventually(() => store.getTask(YOU, 1).suggestedAgent === "money-helper", 5_000, "Suggested agent to change");
  await says("Start with Money helper", "the button to follow Suggested agent");
  assert.equal(await chosenIn(startList), "Money helper");

  // Cleared: Start offers the guess again, as Suggested agent shows it.
  await suggested.selectOption({ label: "None" });
  await eventually(() => store.getTask(YOU, 1).suggestedAgent === null, 5_000, "Suggested agent to clear");
  await says("Start with Writer", "the button to name the guess again");
  assert.equal(await chosenIn(startList), "Writer");
  await page.getByRole("complementary").getByRole("textbox", { name: "Title" }).focus();
  await eventually(async () => (await chosenIn(suggested)) === "Writer (a guess)", 5_000, "Suggested agent to show the guess");

  // Who changes after a pick: Start names who has it.
  await startList.selectOption({ label: "Trainer" });
  await eventually(() => store.getTask(YOU, 1).suggestedAgent === "trainer", 5_000, "the pick to be kept");
  await details.getByRole("combobox", { name: "Who", exact: true }).selectOption({ label: "Claude" });
  await eventually(() => store.getTask(YOU, 1).who === "claude", 5_000, "Who to change");
  await says("Start with Claude", "the button to follow Who");
});

test("B7-1: choosing the guess under Suggested agent gives the agent it names, and never says one was cleared", async (t) => {
  const s = standIns(t);
  const { page, store } = await launchApp(t, { env: s.env(), prepare: (st) => void st.addTask(YOU, { title: GARDEN, due: day(0) }) });
  await open(page, GARDEN);
  const details = page.getByRole("complementary");
  const suggested = details.getByRole("combobox", { name: "Suggested agent", exact: true });
  assert.equal(await chosenIn(suggested), "Writer (a guess)");

  // With the pointer, the list keeps the keys between two choices, and its lines stay as they were.
  await suggested.focus();
  await suggested.selectOption({ label: "Trainer" });
  await eventually(() => store.getTask(YOU, 1).suggestedAgent === "trainer", 5_000, "Trainer to be suggested");
  await suggested.selectOption({ label: "Writer (a guess)" }, { timeout: 5_000 });
  await eventually(() => store.getTask(YOU, 1).suggestedAgent !== "trainer", 5_000, "the choice to be saved");
  assert.equal(store.getTask(YOU, 1).suggestedAgent, "writer", "the line that names Writer gives Writer");
  const lines = store.trail(YOU, 1).map((line) => line.text);
  assert.ok(!lines.includes("Cleared the suggested agent."), lines.join("\n"));
  assert.equal(lines.at(-1), "Changed the suggested agent from Trainer to Writer.");

  // Once it lets go of the keys, it shows Writer, with None to clear it.
  await details.getByRole("textbox", { name: "Title" }).focus();
  await eventually(async () => (await chosenIn(suggested)) === "Writer", 5_000, "Suggested agent to show Writer");
  assert.equal((await suggested.locator("option").first().textContent())?.trim(), "None");
  assert.equal((await details.getByRole("button", { name: /^Start with/ }).innerText()).trim(), "Start with Writer");
});

test("B7-3: a task kept for an agent this Mac doesn't have says so, once: at Start since Batch 13", async (t) => {
  const s = standIns(t);
  const { page } = await launchApp(t, {
    env: s.env(),
    prepare: (st) => {
      // Kept before Batch 7, when any typed name was taken.
      st.addTask(YOU, { title: "Sweep the attic", due: day(0), who: "ghost" });
      const later = st.addTask(YOU, { title: "Sweep the cellar", due: day(0) });
      st.handOff(YOU, later.id, "ghost", new Date(Date.now() + 2 * 86_400_000));
      st.addTask(YOU, { title: "Draft the gate notice", due: day(0), who: "writer" });
    },
  });
  await page.getByRole("button", { name: /^Agents/ }).click();
  // The line by Who (Batch 10, F-12), where the facts' Hand-off line was;
  // and greyed Start's line, at the top (Batch 13, L-4). One says it.
  const details = page.getByRole("complementary");
  const lines = () =>
    details.evaluate((pane) => {
      const who = pane.querySelector<HTMLElement>(".edit-who-note");
      return [who && !who.hidden ? (who.textContent ?? "") : null, pane.querySelector(".start-off")?.textContent ?? null];
    });
  const reads = async (title: string, byWho: string | null, atStart: string | null) => {
    await open(page, title);
    let seen: (string | null)[] = [];
    await eventually(async () => JSON.stringify((seen = await lines())) === JSON.stringify([byWho, atStart]), 5_000, `"${title}" to say: ${byWho} / ${atStart} (it says ${JSON.stringify(seen)})`);
  };
  const missing = "Ghost isn't an agent on this Mac. Pick another beside Start.";
  await reads("Sweep the attic", null, missing);
  // Handed off too: it can't start, so the same words, not a day.
  await reads("Sweep the cellar", null, missing);
  // An agent the Mac has keeps the line it had.
  await reads("Draft the gate notice", "Writer won't start on this by itself. Press Start, or ask an agent to hand it off.", null);
});

test("B7-2: start-handoffs names the agent as the window does, and its JSON keeps the agent's own name", async (t) => {
  const stand = standIns(t);
  stand.claudeMode("exit");
  const env = (dir: string) => ({ ...stand.handoffEnv(dir), PATH: "/usr/bin:/bin" });

  // A hand-off kept for an agent this Mac doesn't have: one spelling in the line, as the window would say it.
  const lost = scratchFolder(t);
  const lostStore = storeIn(t, lost);
  const attic = lostStore.addTask(YOU, { title: "Sweep the attic" });
  lostStore.handOff(YOU, attic.id, "ghost", new Date(Date.now() + 60_000));
  setHandoffTimeBehindTheStore(lostStore.file, attic.id, new Date(Date.now() - 1_000));
  const failed = tasks(lost, ["start-handoffs"], env(lost));
  assert.equal(failed.code, 2, failed.out);
  assert.equal(failed.err, `Couldn't start Ghost on ${attic.ref}: there is no agent called Ghost on this Mac. It will be tried again at the next check.\n`);
  assert.match(lostStore.trail(YOU, attic.id).at(-1)!.text, /\(there is no agent called Ghost on this Mac\)\.$/);

  /** A data folder with one hand-off to the money helper that is due now. */
  const due = (title: string) => {
    const dir = scratchFolder(t);
    const store = storeIn(t, dir);
    const task = store.addTask(YOU, { title });
    store.handOff(YOU, task.id, "money-helper", new Date(Date.now() + 60_000));
    setHandoffTimeBehindTheStore(store.file, task.id, new Date(Date.now() - 1_000));
    return { dir, task };
  };

  // Its first line is the heartbeat's notification.
  const words = due("Check the budget");
  const said = tasks(words.dir, ["start-handoffs"], env(words.dir));
  assert.equal(said.code, 0, said.err);
  assert.equal(said.out, `Started Money helper on ${words.task.ref} in Rex: Check the budget\n`);
  await eventually(() => stand.claudeCalls().length === 1, 10_000, "claude to be started");

  const json = due("Check the budget again");
  const ran = tasks(json.dir, ["start-handoffs", "--json"], env(json.dir));
  assert.equal(ran.code, 0, ran.err);
  assert.equal(JSON.parse(ran.out).started[0].agent, "money-helper", "programs get the agent's own name");
  await eventually(() => stand.claudeCalls().length === 2, 10_000, "claude to be started");
});

test("B7-2: tasks show names agents as the window does, and its JSON keeps their own names", (t) => {
  const dir = scratchFolder(t);
  const store = storeIn(t, dir);
  const task = store.addTask(YOU, { title: "Draft the newsletter", suggestedAgent: "money-helper" });
  store.handOff(YOU, task.id, "writer", new Date(Date.now() + 2 * 86_400_000));
  const other = store.addTask(YOU, { title: "Check the budget" });
  const { session } = store.startSession(YOU, other.id, "financial-advisor");
  store.addTrailLine(asSession(session), other.id, "Halfway there");

  const shown = tasks(dir, ["show", task.ref]);
  assert.equal(shown.code, 0, shown.err);
  assert.match(shown.out, /^Who: +Writer$/m);
  assert.match(shown.out, /^Suggested agent: +Money helper$/m);
  assert.match(shown.out, /^Hand-off: +Writer starts on it from \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/m);
  const json = tasksJson(dir, ["show", task.ref]);
  assert.deepEqual([json.who, json.suggestedAgent], ["writer", "money-helper"]);

  const trail = tasks(dir, ["show", other.ref]);
  assert.equal(trail.code, 0, trail.err);
  assert.match(trail.out, new RegExp(`^ {2}\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2} {2}Financial advisor, in session ${session.ref}: Halfway there$`, "m"));
});

test("B7-5: the connector, started as the person's own sessions start it, finds their agents in their home folder", async (t) => {
  const connector = join(ROOT, "dist", "connector.cjs");
  assert.ok(existsSync(connector), "Build first: node scripts/build.mjs");
  // A throwaway home that holds one agent, never the person's own.
  const home = scratchFolder(t);
  assert.notEqual(realpathSync(home), realpathSync(homedir()));
  mkdirSync(join(home, ".claude", "agents"), { recursive: true });
  writeFileSync(join(home, ".claude", "agents", "writer.md"), "---\nname: writer\ndescription: Drafts posts in his voice.\n---\n");
  const data = scratchFolder(t);
  const store = openTestStore(t, data);
  store.addTask(YOU, { title: "Draft a post" });
  store.addTask(YOU, { title: "Draft another post" });

  // As setup registers it for Claude Code: the app's program in Node mode on
  // the bundled connector. No agents folder is named, and nothing in its
  // environment says a test runs it. Only the data folder and home are throwaways.
  const env = { HOME: home, TASKS_DATA_DIR: data, ELECTRON_RUN_AS_NODE: "1" };
  const c = await connect(t, data, {}, { command: ELECTRON, args: [connector], env });
  const taken = await c.call("hand_off", { id: 1, agent: "Writer" });
  assert.equal(taken.isError, false, taken.text);
  assert.equal(taken.data.who, "writer");
  const refused = await c.call("hand_off", { id: 2, agent: "wrtier" });
  assert.equal(refused.isError, true, refused.text);
  assert.equal(refused.text, `This Mac has no agent called "wrtier". Use one it has: claude, writer.`);
  assert.equal(store.getTask(YOU, 2).who, null, "nothing handed off");
  await c.close();
});

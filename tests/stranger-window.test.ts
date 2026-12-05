// Batch 14, item 3: the window and the connector on a Mac that is not the
// owner's, and on one laid out like the owner's. Each runs on a made-up home
// (stranger-macs.ts) with its own throwaway data folder and a hidden window.
// - None of the owner's tools: no Rex, no Claude Code, no agents folder, no
//   heartbeat, no work-folder file, and only /usr/bin:/bin on the PATH. The
//   window opens, tasks are added, finished and deferred, Start is greyed
//   and says what is missing and where to get it (both at once since Batch
//   25, F-7), and a handed-off task says nothing on this Mac will start it. The
//   connector works, and its hand_off says the same to the agent.
// - Laid out like the owner's (stand-ins for Rex and Claude Code, the heartbeat with
//   its hand-offs job, a work-folder file): none of the new lines shows.
// Nothing real is started: Rex and Claude Code are missing or stand-ins.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { COMMAND } from "../src/name.ts";
import { SHOW_NEEDS, START_NEEDS_BOTH, START_NEEDS_REX, startAnswers, startFacts } from "../src/main/start.ts";
import { HANDOFF_HOW } from "../src/renderer/start/state.ts";
import { connect, openTestStore } from "./helpers/connector-client.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { removeQuietly, SCRATCH_PREFIX, scratchFolder } from "./helpers/scratch.ts";
import { eventually, launchApp, type RunningApp } from "./helpers/window.ts";
import { likeOwners, stranger, type MadeUpMac } from "./stranger-macs.ts";
import { chooseMenu, findAndOpen, rowOf, rowShown, storeHas, TODAY } from "./window-edit-helpers.ts";
import { cli as YOU } from "./helpers/store-setup.ts";

const FIRST_RUN = "No tasks yet. Type one in Add a task, or press Control-Option-Space from any app.";
const NOTHING_STARTS = `Nothing on this Mac runs \`${COMMAND} start-handoffs\` on a schedule`;

/** The environment of a Mac with none of the owner's tools: Rex and Claude Code where they would be, but not there. */
function strangerEnv(mac: MadeUpMac): Record<string, string> {
  return {
    HOME: mac.home,
    PATH: "/usr/bin:/bin",
    TASKS_REX: join(mac.home, "Library", "Application Support", "com.superlogical.rex", "rex"),
    TASKS_CLAUDE: join(mac.home, ".local", "bin", "claude"),
    TASKS_OPEN: "/usr/bin/false",
    TASKS_AGENTS_DIR: join(mac.home, ".claude", "agents"),
  };
}

/** The app on a made-up home, hidden, with its own data folder. The home goes after the app has closed. */
async function launchOn(t: TestContext, layout: (root: string) => MadeUpMac, env: (mac: MadeUpMac) => Record<string, string>): Promise<RunningApp & { mac: MadeUpMac }> {
  const root = mkdtempSync(join(tmpdir(), SCRATCH_PREFIX));
  try {
    const mac = layout(root);
    return { ...(await launchApp(t, { env: env(mac) })), mac };
  } finally {
    t.after(() => removeQuietly(root));
  }
}

/** What the top of the open task shows. */
const readTop = (page: Page) =>
  page.evaluate(() => {
    const box = document.getElementById("detail-start")!;
    const start = box.querySelector<HTMLButtonElement>(".start-button");
    return {
      start: start?.textContent ?? null,
      greyed: start?.disabled ?? null,
      off: box.querySelector(".start-off-why")?.textContent ?? null,
      state: [...box.querySelectorAll(".start-running, .start-stopped, .start-note")].map((el) => [...el.children].map((c) => c.textContent ?? "").filter(Boolean).join(" | ")),
    };
  });

test("on a Mac with none of the owner's tools: the window opens, tasks are added, finished and deferred, Start says what is missing, and a hand-off says nothing will start it", async (t) => {
  const { app, page, store } = await launchOn(t, stranger, strangerEnv);
  const empty = page.locator("#view .view-empty");
  await eventually(async () => (await empty.textContent()) === FIRST_RUN, 10_000, "the first run's words");

  // Added from the box.
  const box = page.locator(".quick-add-input");
  await box.fill("Water the plants today");
  await box.press("Enter");
  await storeHas(store, 1, (x) => x.title === "Water the plants" && x.due === TODAY, "the first task");
  await box.fill("Call the bank today");
  await box.press("Enter");
  await storeHas(store, 2, (x) => x.title === "Call the bank", "the second task");

  // Finished, by its box.
  await rowShown(page, 1);
  await rowOf(page, 1).locator(".row-done").click();
  await storeHas(store, 1, (x) => x.status === "done", "the first task done");

  // Opened: Start is greyed, with what is missing and where to get it, and so is the Task menu's Start.
  await findAndOpen(page, "bank", 2);
  const top = (await eventually(async () => {
    const s = await readTop(page);
    return s.off !== null ? s : null;
  }, 5_000, "Start greyed with why"))!;
  assert.deepEqual([top.start, top.greyed, top.off], ["Start with Claude", true, START_NEEDS_BOTH]);
  assert.equal(await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("start")!.enabled), false);
  assert.equal(await page.locator(".start-failed").count(), 0, "nothing failed: nothing was tried");

  // Deferred a week, from the menu.
  await chooseMenu(app, "defer-week");
  await storeHas(store, 2, (x) => x.deferUntil !== null && x.deferUntil > TODAY, "the second task deferred");

  // Handed to Claude: nothing on this Mac runs the hand-offs, and its line says so, and what would.
  const later = store.addTask(YOU, { title: "Sort the receipts" });
  store.handOff(YOU, later.id, "claude");
  await findAndOpen(page, "receipts", later.id);
  const handed = (await eventually(async () => {
    const s = await readTop(page);
    return s.state.length > 0 ? s : null;
  }, 5_000, "the hand-off's line"))!;
  assert.deepEqual(handed.state, [`Handed to Claude, but nothing on this Mac will start it. | ${HANDOFF_HOW}`]);
  assert.equal(HANDOFF_HOW, `Hand-offs start when something runs ${COMMAND} start-handoffs on a schedule. Help says how.`);
  assert.equal(handed.off, START_NEEDS_BOTH);
});

test("on a Mac with none of the owner's tools, the connector lists, adds, reads, finishes and hands off, and tells the agent nothing will start it", async (t) => {
  const root = scratchFolder(t);
  const mac = stranger(root);
  const store = openTestStore(t, mac.data);
  const mine = store.addTask(YOU, { title: "Renew the passports" });
  const agent = await connect(t, mac.data, strangerEnv(mac));

  const listed = await agent.call("list_tasks", {});
  assert.equal(listed.isError, false, listed.text);
  assert.ok(listed.text.includes(mine.ref));
  const added = await agent.call("add_task", { title: "Book the dentist" });
  assert.equal(added.isError, false, added.text);
  const read = await agent.call("read_task", { id: mine.ref });
  assert.equal(read.isError, false, read.text);
  const done = await agent.call("finish_task", { id: added.data.ref, note: "Booked for Tuesday." });
  assert.equal(done.isError, false, done.text);

  const handed = await agent.call("hand_off", { id: mine.ref, agent: "claude" });
  assert.equal(handed.isError, false, handed.text);
  assert.ok(handed.text.includes(NOTHING_STARTS), handed.text);
  const writer = await agent.call("hand_off", { id: mine.ref, agent: "writer" });
  assert.equal(writer.isError, true);
  assert.match(writer.text, /no agent called "writer"/);
  // Its own words name no tool of the owner's as the way.
  const tools = await agent.request("tools/list");
  const handOff = (tools.result as { tools: { name: string; description: string }[] }).tools.find((tool) => tool.name === "hand_off")!;
  assert.match(handOff.description, new RegExp(`Something that runs \`${COMMAND} start-handoffs\` on a schedule on the person's Mac, such as a launchd job, starts`));
});

test("with Claude Code but no Rex: Start says Rex is needed, and a click or Show in Rex starts nothing", async (t) => {
  const root = scratchFolder(t);
  const mac = stranger(root);
  const stand = standIns(t);
  const env = { ...process.env, ...strangerEnv(mac), TASKS_CLAUDE: stand.claude, TASKS_DATA_DIR: mac.data };
  const store = openTestStore(t, mac.data);
  const task = store.addTask(YOU, { title: "Tidy the garage" });
  assert.deepEqual(startFacts(task, env), { startNeeds: START_NEEDS_REX });
  const answers = startAnswers(store, env);
  assert.deepEqual(await answers.start(task.id, "claude"), { ok: false, code: "failed", message: START_NEEDS_REX });
  assert.deepEqual(await answers.showInRex(1), { ok: false, code: "failed", message: SHOW_NEEDS });
  assert.deepEqual(store.sessions(YOU), [], "nothing started");
  assert.equal(stand.claudeCalls().length, 0);
});

test("on a home laid out like the owner's, none of the new lines shows: Start is offered, and a hand-off starts as it did", async (t) => {
  const stand = standIns(t);
  const { app, page, store, folder, mac } = await launchOn(t, likeOwners, (m) => ({ ...stand.env(), HOME: m.home }));
  const task = store.addTask(YOU, { title: "Draft the newsletter" });
  store.handOff(YOU, task.id, "writer");
  await findAndOpen(page, "newsletter", task.id);
  const top = await eventually(async () => {
    const s = await readTop(page);
    return s.state.length > 0 ? s : null;
  }, 5_000, "the hand-off's line");
  assert.deepEqual(top, { start: "Start with Writer", greyed: false, off: null, state: ["Writer starts it as soon as it can"] });
  assert.equal(await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("start")!.enabled), true);
  assert.equal(await page.locator(".start-handoff-none, .start-off").count(), 0);

  // The connector's hand_off says nothing more than it did.
  const agent = await connect(t, folder, { ...stand.env(), HOME: mac.home });
  const other = store.addTask(YOU, { title: "Plan the week" });
  const handed = await agent.call("hand_off", { id: other.ref, agent: "trainer" });
  assert.equal(handed.isError, false, handed.text);
  assert.equal(handed.text.split("\n")[0], `Handed ${other.ref} to trainer, to start now.`);
});

// The fresh reader's findings (Batch 7), each written
// as the app should behave by the spec, the help or Corillo's look. Each one
// fails on the app the reader tried, so each is marked todo with its finding's
// ID: a fix builder removes the todo when the fix lands.
//
// Everything runs on throwaway data folders, with the window hidden and the
// rex and claude stand-ins. Days are worked out from today, as the app's own
// clock is the real one.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ElectronApplication, Page } from "playwright-core";
import { connect, TEST_AGENTS, YOU } from "./helpers/connector-client.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { asSession } from "./helpers/store-setup.ts";
import { eventually, launchApp } from "./helpers/window.ts";

/** A day `offset` days from today, as YYYY-MM-DD in the Mac's own time. */
function day(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Click a menu item by its label, as a person does with the menu or its keys. */
async function menu(app: ElectronApplication, label: string): Promise<void> {
  await app.evaluate(({ Menu, BrowserWindow }, label) => {
    const find = (m: Electron.Menu): Electron.MenuItem | undefined => {
      for (const item of m.items) {
        if (item.label === label) return item;
        const inner = item.submenu && find(item.submenu);
        if (inner) return inner;
      }
      return undefined;
    };
    const item = find(Menu.getApplicationMenu()!);
    if (!item) throw new Error(`No menu item ${label}`);
    item.click(undefined, BrowserWindow.getAllWindows()[0], {} as Electron.KeyboardEvent);
  }, label);
}

/** Open a task's details by clicking its row. */
async function open(page: Page, title: string): Promise<void> {
  await page.locator("main li", { hasText: title }).first().getByText(title, { exact: true }).click();
  await page.getByRole("complementary").getByRole("textbox", { name: "Title" }).waitFor();
}

/** Open every closed group in the Tasks tab, so every row is drawn. */
async function openAllGroups(page: Page): Promise<void> {
  for (const heading of await page.locator("main h2 button[aria-expanded=false]").all()) if (await heading.isVisible()) await heading.click();
}

/** Set Who in the open task to the writer, whichever way the details offer it. */
async function setWhoToWriter(page: Page): Promise<void> {
  const who = page.getByRole("complementary").getByRole("combobox", { name: "Who" });
  const labels = await who.locator("option").allTextContents();
  const writer = labels.find((l) => l.trim().toLowerCase() === "writer");
  if (writer) {
    await who.selectOption({ label: writer });
  } else {
    await who.selectOption({ label: "Another agent…" });
    const box = page.getByRole("complementary").getByRole("textbox", { name: "Who: another agent" });
    await box.fill("writer");
    await box.press("Enter");
  }
}

test("R-1: choosing an agent under Who in the window either hands the task off or says nothing will start", async (t) => {
  const s = standIns(t);
  const { page, store } = await launchApp(t, {
    env: s.env(),
    prepare: (st) => void st.addTask(YOU, { title: "Draft the autumn newsletter", due: day(0) }),
  });
  await open(page, "Draft the autumn newsletter");
  await setWhoToWriter(page);
  await eventually(() => store.getTask(YOU, 1).who?.toLowerCase() === "writer", 5_000, "Who to be the writer");

  // Agents "shows what you handed to agents" (spec, Tasks). A task that only
  // has the writer's name on it is never started: the heartbeat starts only
  // hand-offs. So the window either makes it a hand-off, or says plainly that
  // the writer won't start on it, and how to have it start.
  const task = store.getTask(YOU, 1);
  const details = await page.getByRole("complementary").innerText();
  assert.ok(
    task.handoffAt !== null || /won.t start|will not start|nothing starts|not handed|hand (it )?off|start (it )?(later|at|on)\b/i.test(details),
    `Who is the writer, nothing is handed off, and the details don't say so:\n${details}`,
  );
});

test("R-2: Who lists your agents, and the name the window shows is the agent Start can start", async (t) => {
  const s = standIns(t);
  s.claudeMode("wait");
  const { page, store } = await launchApp(t, {
    env: s.env(),
    prepare: (st) => {
      st.addTask(YOU, { title: "Fix the gate", due: day(0) });
      // Kept before the fix in the capitals the window shows: still the writer.
      st.addTask(YOU, { title: "Draft the gate notice", due: day(0), who: "Writer" });
    },
  });
  await open(page, "Fix the gate");
  const details = page.getByRole("complementary");
  const options = async (name: string) => (await details.getByRole("combobox", { name, exact: true }).locator("option").allTextContents()).map((l) => l.trim());
  const startList = await options("Pick another agent");
  // "Who: You, or one of your agents." Start's list knows them; Who and Suggested agent offer the same, and nothing typed.
  assert.deepEqual(await options("Who"), ["You", ...startList]);
  assert.deepEqual(await options("Suggested agent"), ["None", ...startList]);

  // Chosen under Who, the writer is kept by its own name, and is on Start's list once.
  await details.getByRole("combobox", { name: "Who", exact: true }).selectOption({ label: "Writer" });
  await eventually(() => store.getTask(YOU, 1).who !== null, 5_000, "Who to change");
  assert.equal(store.getTask(YOU, 1).who, "writer");
  assert.equal(store.trail(YOU, 1).at(-1)!.text, "Set Who to Writer.", "the trail names it as the window does");
  const listed = await options("Pick another agent");
  assert.equal(listed.filter((l) => l === "Writer").length, 1, `Writer once in Start's list: ${listed.join(", ")}`);

  // A task that already holds "Writer": that agent, shown under Who, once on Start's list, and Start starts the writer.
  await page.getByRole("button", { name: /^Agents/ }).click();
  await open(page, "Draft the gate notice");
  const who = await details.getByRole("combobox", { name: "Who", exact: true }).evaluate((select: HTMLSelectElement) => select.selectedOptions[0]?.textContent ?? "");
  assert.equal(who, "Writer");
  const again = await options("Pick another agent");
  assert.equal(again.filter((l) => l === "Writer").length, 1, `Writer once in Start's list: ${again.join(", ")}`);
  await details.getByRole("button", { name: "Start with Writer" }).click();
  await eventually(() => store.getTask(YOU, 2).status === "in_progress", 10_000, "the writer to start");
  assert.equal(store.sessions(YOU, { taskId: 2 })[0]!.agent, "writer");
  assert.equal(store.getTask(YOU, 2).who, "writer", "kept by its own name from now on");
  await eventually(() => s.claudeCalls().length === 1, 10_000, "claude to be started");
  const call = s.claudeCalls()[0]!;
  assert.equal(call.args[call.args.indexOf("--agent") + 1], "writer");
  s.release();
});

test("R-2: the connector doesn't hand a task to an agent this Mac doesn't have", async (t) => {
  const s = standIns(t);
  const folder = scratchFolder(t);
  const agent = await connect(t, folder, { TASKS_AGENTS_DIR: s.agents });
  await agent.call("add_task", { title: "Draft a post" });
  await agent.call("add_task", { title: "Tidy the downloads" });

  // "Writer", as the window spells it, is the writer (review M-17: this once passed when it was refused too).
  const capital = await agent.call("hand_off", { id: 1, agent: "Writer" });
  assert.equal(capital.isError, false, capital.text);
  assert.equal(capital.data.who, "writer");

  // A misspelling is refused now, not found out by the heartbeat twice later.
  const typo = await agent.call("hand_off", { id: 2, agent: "wrtier" });
  assert.equal(typo.isError, true, typo.text);
  await agent.close();
});

test("R-3: Command-Z undoes a defer made with D, right after Return", async (t) => {
  const { page, app, store } = await launchApp(t, {
    prepare: (st) => {
      st.addTask(YOU, { title: "Buy milk", due: day(0) });
      st.addTask(YOU, { title: "Fix the gate", due: day(0) });
    },
  });
  await open(page, "Fix the gate");
  await page.keyboard.press("d");
  await page.keyboard.type("tomorrow");
  await page.keyboard.press("Enter");
  await eventually(() => store.getTask(YOU, 2).deferUntil === day(1), 5_000, "the defer");
  // The keys are back on the list, as after T and W: where it was, on no other row (Batch 10, F-4).
  await page.waitForFunction(() => document.activeElement === document.querySelector("main"), undefined, { timeout: 3_000 });

  // "Command-Z undoes your last change" (help): the last change is the defer.
  await menu(app, "Undo");
  await eventually(() => store.getTask(YOU, 2).deferUntil === null, 3_000, "the defer to be undone").catch(() => undefined);
  assert.equal(store.getTask(YOU, 2).deferUntil, null);
  await eventually(async () => (await page.locator("main li", { hasText: "Fix the gate" }).count()) === 1, 3_000, "the task back on the list");
});

test("R-3: Escape in Defer until keeps the day typed (Batch 12) and gives the keys back to the list", async (t) => {
  const { page, store } = await launchApp(t, {
    prepare: (st) => {
      st.addTask(YOU, { title: "Buy milk", due: day(0) });
      st.addTask(YOU, { title: "Fix the gate", due: day(0) });
    },
  });
  await open(page, "Fix the gate");
  await page.keyboard.press("d");
  // Today, so the task stays in the list.
  await page.keyboard.type("today");
  await page.keyboard.press("Escape");
  // Kept, as a click away keeps it (Batch 12; it put the box back before).
  await eventually(() => store.getTask(YOU, 2).deferUntil === day(0), 5_000, "the day typed, kept");
  // On the open task's row, the same place Return leaves them.
  await page.waitForFunction(() => document.activeElement?.closest<HTMLElement>("main .row")?.dataset.taskId === "2", undefined, { timeout: 3_000 });
  // The list's keys work at once: T defers the open task to tomorrow.
  await page.keyboard.press("t");
  await eventually(() => store.getTask(YOU, 2).deferUntil === day(1), 5_000, "T to defer it");
});

test("R-5: the window shows a hand-off's day, not its time of day", async (t) => {
  const start = new Date();
  start.setDate(start.getDate() + 2);
  start.setHours(9, 0, 0, 0);
  const { page } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (st) => {
      const task = st.addTask(YOU, { title: "Plan next week's workouts" });
      st.handOff(YOU, task.id, "trainer", start);
    },
  });
  await page.getByRole("button", { name: /^Agents/ }).click();
  await openAllGroups(page);
  await open(page, "Plan next week's workouts");
  // "A start time is the one place a time of day appears, and only agents and the hand-off see it."
  // Said under the row of actions since Batch 10 (F-23): the agent and the day only.
  const handoff = await page.getByRole("complementary").locator("#detail-start .start-status").innerText();
  assert.match(handoff, /^Trainer starts it \w+/);
  assert.doesNotMatch(handoff, /\d{1,2}:\d{2}/);
  // The line's own words: the line's head says when it was written, with its time, as every trail line does.
  const handedLine = await page.getByRole("complementary").locator("li", { hasText: "Handed to" }).locator(".trail-text").innerText();
  assert.match(handedLine, /^Handed to Trainer, to start \w{3}, \w{3} \d{1,2}(, \d{4})?\.$/);
  assert.doesNotMatch(handedLine, /\d{1,2}:\d{2}/);
});

test("R-7: Suggested agent shows the agent Start offers for a task you typed", async (t) => {
  const s = standIns(t);
  const { page } = await launchApp(t, {
    env: s.env(),
    prepare: (st) => void st.addTask(YOU, { title: "Draft the newsletter about the garden", due: day(0) }),
  });
  await open(page, "Draft the newsletter about the garden");
  const details = page.getByRole("complementary");
  assert.match((await details.getByRole("button", { name: /^Start with/ }).innerText()).trim(), /Writer/);
  // "Suggested agent: the agent that fits the task. Start offers it first."
  const shown = await details.getByRole("combobox", { name: "Suggested agent" }).evaluate((select: HTMLSelectElement) => select.selectedOptions[0]?.textContent ?? "");
  assert.match(shown, /writer/i);
});

test("R-8: in Review, a waiting task's row shows its due day as the Tasks tab does", async (t) => {
  const { page } = await launchApp(t, {
    prepare: (st) => {
      st.addTask(YOU, { title: "Water the plants", due: day(-10) });
      const own = st.addTask(YOU, { title: "Sweep the inbox" });
      st.handOff(YOU, own.id, "claude");
      const { session } = st.startSession({ kind: "app", why: "its hand-off was due" }, own.id, "claude", { handoff: true });
      const run = asSession(session);
      st.addTask(run, { title: "Pay the overdue invoice", due: day(-10) });
      st.addTask(run, { title: "Pay the invoice", due: day(19) });
      st.addTask(run, { title: "Sort the photos" });
    },
  });
  /** The days on a row's right: the day each means, its words, and whether it is marked past due. */
  const days = async (title: string) => {
    const row = page.locator("main li", { hasText: title });
    await row.waitFor();
    return row.locator("time").evaluateAll((els) => els.map((el) => ({ day: (el as HTMLTimeElement).dateTime, words: el.textContent?.trim(), late: el.classList.contains("late") })));
  };
  // How the Tasks tab writes and marks a day ten days past due.
  const [pastDue] = await days("Water the plants");
  assert.equal(pastDue?.late, true);

  await page.getByRole("tab", { name: /Review/ }).click();
  // In the Tasks tab, "Today" on the right of a row means due today. Here it
  // meant made today, for a task ten days past due. Now the same place shows
  // the due day, written and marked as the Tasks tab does.
  assert.deepEqual(await days("Pay the overdue invoice"), [{ day: day(-10), words: pastDue!.words, late: true }]);
  const [later, ...more] = await days("Pay the invoice");
  assert.equal(more.length, 0);
  assert.equal(later?.day, day(19));
  assert.equal(later?.late, false);
  assert.notEqual(later?.words, "Today");
  // No due day: no day.
  assert.deepEqual(await days("Sort the photos"), []);
});

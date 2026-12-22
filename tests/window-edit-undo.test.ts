// Undo: each kind of change taken back as a new change through the store
// (the trail only grows), as you in the window. Edit > Undo is Command-Z;
// in a text box it undoes the typing there instead.
import test from "node:test";
import assert from "node:assert/strict";
import { addDays, databaseFile, openStore } from "../src/store/index.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu, CLI, focused, IN_WINDOW, noticeSays, openTask, rowOf, storeHas, taskIn, TODAY, TOMORROW } from "./window-edit-helpers.ts";
import { ownSession as AGENT } from "./helpers/store-setup.ts";

test("undo takes back an add, a finish, a drop, bringing back, a change and a defer, each as a new change", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Mow the lawn", due: TODAY }) });
  const undo = () => chooseMenu(app, "undo");

  // An add is undone by dropping it.
  await page.locator(".quick-add-input").fill("Buy stamps");
  await page.locator(".quick-add-input").press("Enter");
  await storeHas(store, 2, (x) => x.status === "open", "the add");
  await page.locator(".quick-add-input").blur();
  await undo();
  await storeHas(store, 2, (x) => x.status === "dropped", "the add undone");
  await noticeSays(page, 'Undid adding "Buy stamps".');

  // A finish, by bringing it back.
  await rowOf(page, 1).locator(".row-done").click();
  await storeHas(store, 1, (x) => x.status === "done", "the finish");
  await undo();
  await storeHas(store, 1, (x) => x.status === "open", "the finish undone");
  await noticeSays(page, 'Undid marking "Mow the lawn" done.');

  // A change, by setting the old parts back.
  await openTask(page, 1);
  await page.locator("#detail-fields .edit-title").fill("Mow the back lawn");
  await page.locator("#detail-fields .edit-title").press("Enter");
  await storeHas(store, 1, (x) => x.title === "Mow the back lawn", "the change");
  await page.locator("#detail-fields .edit-title").blur();
  await undo();
  await storeHas(store, 1, (x) => x.title === "Mow the lawn", "the change undone");
  await noticeSays(page, 'Undid the change to "Mow the lawn".');

  // A defer, the same way.
  await page.keyboard.press("t");
  await storeHas(store, 1, (x) => x.deferUntil === TOMORROW, "the defer");
  await undo();
  await storeHas(store, 1, (x) => x.deferUntil === null, "the defer undone");

  // A drop, by bringing it back; bringing back, by dropping it again.
  await page.locator("#detail .task-actions").getByRole("button", { name: "Drop" }).click();
  await storeHas(store, 1, (x) => x.status === "dropped", "the drop");
  await page.locator("#detail .task-actions").getByRole("button", { name: "Bring back" }).click();
  await storeHas(store, 1, (x) => x.status === "open", "brought back");
  await undo();
  await storeHas(store, 1, (x) => x.status === "dropped", "bringing back undone");
  await undo();
  await storeHas(store, 1, (x) => x.status === "open", "the drop undone");

  // Earlier changes were already taken back; nothing is left.
  for (let i = 0; i < 4; i++) await undo();
  await noticeSays(page, "Nothing to undo.");

  // Nothing was taken off the trail: every change and every undo is a line on it, by you in the window.
  assert.deepEqual(
    store.trail(CLI, 1).map((l) => l.kind),
    ["made", "done", "restored", "changed", "changed", "changed", "changed", "dropped", "restored", "dropped", "restored"],
  );
  for (const line of store.trail(CLI, 1).slice(1)) assert.deepEqual(line.by, IN_WINDOW);
  assert.deepEqual(
    store.trail(CLI, 2).map((l) => l.kind),
    ["made", "dropped"],
  );
});

test("undo leaves alone what an agent changed since", async (t) => {
  const { app, page, store, folder } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Write the toast", due: TODAY }) });
  await openTask(page, 1);
  const pane = page.locator("#detail-fields");
  await pane.locator(".edit-title").fill("Write the wedding toast");
  await pane.locator(".edit-title").press("Enter");
  await pane.getByLabel("Due", { exact: true }).fill("tomorrow");
  await pane.getByLabel("Due", { exact: true }).press("Enter");
  await storeHas(store, 1, (x) => x.due === TOMORROW, "the person's due day");
  await pane.getByLabel("Due", { exact: true }).blur();

  const agent = openStore(databaseFile(folder));
  t.after(() => agent.close());
  agent.updateTask(AGENT, 1, { due: addDays(TODAY, 5) });

  // The person's last change was the due day, and the agent changed it since: it stays as the agent left it.
  await chooseMenu(app, "undo");
  await noticeSays(page, 'Nothing to undo: "Write the wedding toast" has changed since.');
  assert.equal(taskIn(store, 1).due, addDays(TODAY, 5));

  // The title is still as the person left it, so that change can be taken back.
  await chooseMenu(app, "undo");
  await storeHas(store, 1, (x) => x.title === "Write the toast", "the title undone");
  assert.equal(taskIn(store, 1).due, addDays(TODAY, 5));
});

test("in a text box, Command-Z undoes the typing there, not the last change", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Return the library books", due: TODAY }) });
  await rowOf(page, 1).locator(".row-done").click();
  await storeHas(store, 1, (x) => x.status === "done", "the finish");

  const box = page.locator(".quick-add-input");
  await box.click();
  await page.keyboard.type("Half a thought");
  await chooseMenu(app, "undo");
  await eventually(async () => (await box.inputValue()) === "", 5_000, "the typing to be undone");
  assert.equal(taskIn(store, 1).status, "done", "the finish stands");
  assert.match(await focused(page), /quick-add-input/);

  // Out of the box, Command-Z is the window's again.
  await box.blur();
  await chooseMenu(app, "undo");
  await storeHas(store, 1, (x) => x.status === "open", "the finish undone");
});

test("an add or a finish an agent has moved on since isn't undone, and says so", async (t) => {
  const { app, page, store, folder } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Book the venue", due: TODAY }) });
  const agent = openStore(databaseFile(folder));
  t.after(() => agent.close());

  // The person marks T-1 done, and an agent writes on it before they undo.
  await rowOf(page, 1).locator(".row-done").click();
  await storeHas(store, 1, (x) => x.status === "done", "the finish");
  agent.addTrailLine(AGENT, 1, "Confirmed the booking by email.");
  await chooseMenu(app, "undo");
  await noticeSays(page, 'Nothing to undo: "Book the venue" has changed since.');
  assert.equal(taskIn(store, 1).status, "done");

  // The person adds T-2, and an agent starts work on it before they undo.
  await page.locator(".quick-add-input").fill("Order the flowers");
  await page.locator(".quick-add-input").press("Enter");
  await storeHas(store, 2, (x) => x.status === "open", "the add");
  await page.locator(".quick-add-input").blur();
  agent.startWork(AGENT, 2);
  await chooseMenu(app, "undo");
  await noticeSays(page, 'Nothing to undo: "Order the flowers" has changed since.');
  assert.equal(taskIn(store, 2).status, "in_progress", "the agent's work stands");
});

test("undoing a finish of a task in progress brings it back in progress", async (t) => {
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => {
      const task = s.addTask(CLI, { title: "Draft the newsletter", due: TODAY });
      s.startWork(AGENT, task.id);
    },
  });
  await openTask(page, 1);
  await page.locator("#detail .task-actions").getByRole("button", { name: "Mark done" }).click();
  await storeHas(store, 1, (x) => x.status === "done", "the finish");
  await chooseMenu(app, "undo");
  await storeHas(store, 1, (x) => x.status === "in_progress", "back in progress");
  await noticeSays(page, 'Undid marking "Draft the newsletter" done.');
  assert.equal(store.trail(CLI, 1).at(-1)?.text, "Brought it back, in progress.");
});

test("undoing a due-day change puts the task back in its place in its day, as the person arranged it (make-better M-12)", async (t) => {
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => {
      for (const title of ["First", "Second", "Third"]) s.addTask(CLI, { title, due: TODAY });
      s.moveTask(CLI, 2, 3); // The person drags Second above Third.
    },
  });
  const order = () =>
    page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.group[data-group="today"] .row')].map((r) => r.querySelector(".row-title")?.textContent).join(", "));
  await eventually(async () => (await order()) === "Second, Third, First", 5_000, "today as he arranged it");

  /** Give the task another due day in its details, then press Command-Z. */
  const moveAndUndo = async (id: number) => {
    await openTask(page, id);
    const due = page.locator("#detail-fields").getByLabel("Due", { exact: true });
    await due.fill("tomorrow");
    await due.press("Enter");
    await storeHas(store, id, (x) => x.due === TOMORROW, "the new due day");
    await due.blur();
    await chooseMenu(app, "undo");
    await storeHas(store, id, (x) => x.due === TODAY, "the due day undone");
  };

  // Third, in the middle of its day, goes back between Second and First.
  await moveAndUndo(3);
  await eventually(async () => (await order()) === "Second, Third, First", 5_000, "Third back in its place");
  // First, last in its day, goes back to the end of it.
  await moveAndUndo(1);
  await eventually(async () => (await order()) === "Second, Third, First", 5_000, "First back at the end");
  assert.deepEqual(
    store.listTasks(CLI).sort((a, b) => a.position - b.position).map((x) => x.title),
    ["Second", "Third", "First"],
    "the store keeps the order too",
  );
});

test("a due-day change leaves the View menu's ticks as they are: it reads the day's order without ticking All or Show Deferred (review B17-R1)", async (t) => {
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => {
      for (const title of ["First", "Second", "Third"]) s.addTask(CLI, { title, due: TODAY });
    },
  });
  await eventually(async () => (await page.locator(".row").count()) === 3, 5_000, "the three rows");
  // The View menu's ticks are looked at between every two things the app does, until the change is in.
  await app.evaluate(({ Menu }) => {
    const seen = new Set<string>();
    const state = { seen, on: true };
    (globalThis as { viewTicks?: typeof state }).viewTicks = state;
    const view = Menu.getApplicationMenu()!.items.find((m) => m.label === "View")!.submenu!.items.filter((i) => i.type === "checkbox" || i.type === "radio");
    const look = () => {
      seen.add(view.filter((i) => i.checked).map((i) => i.label).join(", "));
      if (state.on) setImmediate(look);
    };
    look();
  });
  await openTask(page, 2);
  const due = page.locator("#detail-fields").getByLabel("Due", { exact: true });
  await due.fill("tomorrow");
  await due.press("Enter");
  await storeHas(store, 2, (x) => x.due === TOMORROW, "the new due day");
  await new Promise((resolve) => setTimeout(resolve, 300));
  const seen = await app.evaluate(() => {
    const state = (globalThis as { viewTicks?: { seen: Set<string>; on: boolean } }).viewTicks!;
    state.on = false;
    return [...state.seen];
  });
  assert.deepEqual(seen, ["Tasks, Mine"], "the ticks never left Tasks and Mine");
});

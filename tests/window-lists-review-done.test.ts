// Review and Done, and changes from agents: Review's two groups with the
// count on its tab, Done as a logbook newest first with who did each, and an
// agent's change showing in the window within two seconds, with no refresh.
import test from "node:test";
import assert from "node:assert/strict";
import { addDays, databaseFile, openStore, today as todayOf } from "../src/store/index.ts";
import { launchApp } from "./helpers/window.ts";
import { firstDrawn, group, readScreen, titlesOnScreen, waitForScreen } from "./window-lists-screen.ts";
import { cli as CLI, ownSession as AGENT, window as YOU } from "./helpers/store-setup.ts";

test("Review has its two groups, waiting for your OK and finished by agents, and its tab shows how many", async (t) => {
  const { page } = await launchApp(t, {
    prepare: (store) => {
      const host = store.addTask(YOU, { title: "Weekly sweep", who: "claude" });
      const { session } = store.startSession(CLI, host.id, "claude");
      store.addTask({ kind: "started session", via: "connector", session }, { title: "Unsubscribe from the lists" });
      store.finishTask(AGENT, store.addTask(YOU, { title: "Find the warranty" }).id, "Found it.");
      store.dropTask(AGENT, store.addTask(YOU, { title: "Compare desks" }).id, "Not worth it.");
      store.finishTask(YOU, store.addTask(YOU, { title: "Done by you" }).id);
    },
  });
  await firstDrawn(page);
  assert.equal((await readScreen(page)).reviewCount, 3, "the count is on the tab from the start");
  await page.click(".tab[data-tab='review']");
  const screen = await waitForScreen(page, (s) => s.tab === "review", "Review in front");
  assert.equal(screen.whose, null, "the switch is only on Tasks");
  assert.deepEqual(
    screen.groups.map((g) => [g.key, g.title, g.count, g.open]),
    [
      ["waiting", "Waiting for your OK", 1, true],
      ["finished", "Finished by agents", 2, true],
    ],
  );
  assert.deepEqual(titlesOnScreen(screen), { waiting: ["Unsubscribe from the lists"], finished: ["Compare desks", "Find the warranty"] });
  const waiting = group(screen, "waiting").rows[0]!;
  assert.equal(waiting.who, "Claude", "a waiting task says who made it");
  const [dropped, done] = group(screen, "finished").rows;
  assert.deepEqual([done?.who, done?.done, done?.tag], ["Your session", true, null]);
  assert.deepEqual([dropped?.who, dropped?.done, dropped?.tag], ["Your session", false, "Dropped"]);
  assert.ok(done?.day, "and when");
});

test("an empty Review says so, and its tab has no count", async (t) => {
  const { page } = await launchApp(t);
  await firstDrawn(page);
  await page.click(".tab[data-tab='review']");
  const screen = await waitForScreen(page, (s) => s.tab === "review", "Review in front");
  assert.equal(screen.reviewCount, null);
  assert.ok(screen.groups.every((g) => g.hidden));
  assert.equal(screen.empty, "Nothing to review.");
});

test("Done is a logbook, newest first, with who did each and when; dropped tasks are there too", async (t) => {
  const { page } = await launchApp(t, {
    prepare: (store) => {
      store.finishTask(YOU, store.addTask(YOU, { title: "First done" }).id);
      store.finishTask(AGENT, store.addTask(YOU, { title: "Then an agent's" }).id);
      const host = store.addTask(YOU, { title: "Draft the post" });
      const { session } = store.startSession(YOU, host.id, "writer");
      store.finishTask({ kind: "started session", via: "connector", session }, host.id, "Drafted it.");
      store.dropTask(YOU, store.addTask(YOU, { title: "Dropped last" }).id);
      store.addTask(YOU, { title: "Still open" });
    },
  });
  await firstDrawn(page);
  await page.click(".tab[data-tab='done']");
  const screen = await waitForScreen(page, (s) => s.tab === "done", "Done in front");
  // All done today: one group, under Today (Batch 12, item 5: a group for each day).
  const rows = group(screen, `done:${todayOf(new Date())}`).rows;
  assert.equal(group(screen, `done:${todayOf(new Date())}`).title, "Today");
  assert.deepEqual(
    rows.map((r) => [r.title, r.by, r.done, r.tag]),
    [
      ["Dropped last", "by you", false, "Dropped"],
      ["Draft the post", "by Writer", true, null],
      ["Then an agent's", "by your session", true, null],
      ["First done", "by you", true, null],
    ],
  );
  assert.ok(rows.every((r) => r.day !== null && !Number.isNaN(Date.parse(r.day))), "each says when");
  assert.equal(rows.some((r) => r.title === "Still open"), false);
});

test("an agent's change shows in the window within two seconds: a new task, then its finishing, which moves it to Review", async (t) => {
  const today = todayOf(new Date());
  const { page, folder } = await launchApp(t, { prepare: (store) => void store.addTask(YOU, { title: "Already here", due: today }) });
  await firstDrawn(page);
  const agent = openStore(databaseFile(folder));
  t.after(() => agent.close());

  let started = Date.now();
  const made = agent.addTask(AGENT, { title: "Added by an agent", due: today });
  let screen = await waitForScreen(page, (s) => titlesOnScreen(s).today?.includes("Added by an agent") ?? false, "the agent's task", 2_000);
  assert.ok(Date.now() - started < 2_000);
  assert.equal(screen.counts.mine, 2);

  started = Date.now();
  agent.finishTask(AGENT, made.id, "Did it.");
  screen = await waitForScreen(page, (s) => s.reviewCount === 1 && !(titlesOnScreen(s).today ?? []).includes("Added by an agent"), "the finished task to leave Tasks for Review", 2_000);
  assert.ok(Date.now() - started < 2_000);
  assert.deepEqual(titlesOnScreen(screen).today, ["Already here"]);

  // A closed group's count follows too.
  agent.addTask(AGENT, { title: "For tomorrow", due: addDays(today, 1) });
  await waitForScreen(page, (s) => group(s, "tomorrow").count === 1, "Tomorrow's count", 2_000);
});

test("the list keeps the keys and its place while agents change things", async (t) => {
  const today = todayOf(new Date());
  const { page, folder } = await launchApp(t, {
    prepare: (store) => {
      for (let i = 1; i <= 3; i++) store.addTask(YOU, { title: `Task ${i}`, due: today });
    },
  });
  await firstDrawn(page);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  const keysOn = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.querySelector(".row-title")?.textContent ?? null);
  assert.equal(await keysOn(), "Task 2");
  const agent = openStore(databaseFile(folder));
  t.after(() => agent.close());
  agent.addTask(AGENT, { title: "New from an agent", due: today });
  await waitForScreen(page, (s) => titlesOnScreen(s).today?.includes("New from an agent") ?? false, "the new task", 2_000);
  assert.equal(await keysOn(), "Task 2", "the keys are still on the same task");
  agent.finishTask(AGENT, 2, "Done.");
  await waitForScreen(page, (s) => !(titlesOnScreen(s).today ?? []).includes("Task 2"), "Task 2 to leave", 2_000);
  assert.equal(await keysOn(), "Task 1", "the keys go to the task now in its place");
});

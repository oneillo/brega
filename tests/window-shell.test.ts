// The window's foundation: it runs hidden for tests, it changes the store
// only as you in the window, and it hears about another program's
// changes within a couple of seconds.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { APP_NAME } from "../src/name.ts";
import { addDays, databaseFile, openStore, today as todayOf } from "../src/store/index.ts";
import type { ChangeResult, Detail, View } from "../src/window/contract.ts";
import { childEnv, scratchFolder } from "./helpers/scratch.ts";
import { ELECTRON, eventually, launchApp, ONE_SCALE, ROOT } from "./helpers/window.ts";
import { cli as CLI } from "./helpers/store-setup.ts";

test("in a test the window never shows, the app has no Dock icon, and the window carries the app's name", async (t) => {
  const { app, page } = await launchApp(t);
  const read = () =>
    app.evaluate(({ app: electronApp, BrowserWindow }) => {
      const [w] = BrowserWindow.getAllWindows();
      return { count: BrowserWindow.getAllWindows().length, visible: w?.isVisible(), focused: w?.isFocused(), dock: electronApp.dock?.isVisible(), pid: process.pid };
    });
  // Electron's own answer comes from the Mac a moment late, and under load
  // it reads "in the Dock" for about 25 ms now and then, seconds after the
  // app left it, while the Mac's list of running apps (lsappinfo) says it
  // has no Dock icon throughout (Batch 17, measured). So wait for Electron's
  // answer to settle once, then hold the Mac's own: no Dock icon ("UIElement",
  // not "Foreground") at every read for a whole second, with the window
  // hidden and unfocused at every read.
  await eventually(
    async () => {
      const { dock, pid: _, ...window } = await read();
      assert.deepEqual(window, { count: 1, visible: false, focused: false }, "the window stays hidden while the Dock settles");
      return dock === false;
    },
    5_000,
    "Electron to say the app has no Dock icon",
  );
  const { pid } = await read();
  const until = Date.now() + 1_000;
  do {
    const { dock: _, pid: __, ...window } = await read();
    assert.deepEqual(window, { count: 1, visible: false, focused: false });
    assert.equal(dockKind(pid), "UIElement", "the Mac lists the app with no Dock icon");
    await new Promise((resolve) => setTimeout(resolve, 50));
  } while (Date.now() < until);
  assert.equal(await page.title(), APP_NAME);
});

/** How the Mac's list of running apps has the process: "Foreground" has a Dock icon, "UIElement" none. */
function dockKind(pid: number): string {
  const said = execFileSync("/usr/bin/lsappinfo", ["info", "-only", "ApplicationType", String(pid)], { encoding: "utf8" });
  return /type="([^"]*)"/.exec(said)?.[1] ?? `unknown (${said.trim()})`;
}

test("a change from the window is made as you in the window, and the window gets the task back", async (t) => {
  const { page, store } = await launchApp(t);
  const result = await page.evaluate(() => window.tasks.change({ op: "add", task: { title: "Call the plumber" } }));
  assert.equal(result.ok, true);
  const task = store.getTask(CLI, 1);
  assert.equal(task.title, "Call the plumber");
  assert.deepEqual(task.origin, { kind: "you", via: "window", sessionId: null, agent: null, attended: null });

  const finished = (await page.evaluate(() => window.tasks.change({ op: "finish", id: 1, note: "Fixed" }))) as ChangeResult;
  assert.ok(finished.ok);
  assert.equal(finished.before?.status, "open", "the task as it was comes back, for undo");
  assert.equal(finished.task.status, "done");

  const detail = (await page.evaluate(() => window.tasks.detail(1))) as Detail;
  assert.deepEqual(detail.trail.map((line) => line.kind), ["made", "done"]);
  assert.equal(await page.evaluate(() => window.tasks.detail(99)), null);
});

test("a refused change comes back in plain words and changes nothing", async (t) => {
  const { page, store } = await launchApp(t);
  const empty = (await page.evaluate(() => window.tasks.change({ op: "add", task: { title: "  " } }))) as ChangeResult;
  assert.equal(empty.ok, false);
  assert.ok(!empty.ok && empty.code === "invalid" && empty.message.length > 0);
  const unknown = (await page.evaluate(() => window.tasks.change({ op: "approve", id: 1 } as never))) as ChangeResult;
  assert.equal(unknown.ok, false, "approving isn't a change the window sends yet");
  assert.equal(store.listTasks(CLI).length, 0);
});

test("a change another program makes reaches the window within two seconds", async (t) => {
  const { page, folder } = await launchApp(t);
  await page.evaluate(() => {
    (window as unknown as { heard: number }).heard = 0;
    window.tasks.onChanged(() => void (window as unknown as { heard: number }).heard++);
  });
  const other = openStore(databaseFile(folder));
  t.after(() => other.close());
  const started = Date.now();
  other.addTask(CLI, { title: "Added by an agent" });
  await eventually(() => page.evaluate(() => (window as unknown as { heard: number }).heard > 0), 2_000, "the window to hear of the change");
  assert.ok(Date.now() - started < 2_000);
});

test("the window gets each tab from the main process: Tasks in its five groups, deferred hidden unless asked, Review and Done", async (t) => {
  const today = todayOf(new Date());
  const { page } = await launchApp(t, {
    prepare: (store) => {
      store.addTask(CLI, { title: "Due today", due: today });
      store.addTask(CLI, { title: "Due tomorrow", due: addDays(today, 1) });
      store.addTask(CLI, { title: "Put off", deferUntil: addDays(today, 3) });
      store.finishTask(CLI, store.addTask(CLI, { title: "Already done" }).id);
    },
  });
  const titles = (view: View) => Object.fromEntries(view.groups.map((g) => [g.key, g.rows.map((r) => r.title)]));

  const tasks = (await page.evaluate(() => window.tasks.view({ tab: "tasks", whose: "mine", showDeferred: false }))) as View;
  assert.equal(tasks.today, today);
  assert.deepEqual(titles(tasks), { past_due: [], today: ["Due today"], tomorrow: ["Due tomorrow"], upcoming: [], no_date: [] });
  assert.deepEqual(tasks.whoseCounts, { mine: 2, agents: 0, all: 2 });

  const deferred = (await page.evaluate(() => window.tasks.view({ tab: "tasks", whose: "mine", showDeferred: true }))) as View;
  const putOff = deferred.groups.flatMap((g) => g.rows).find((r) => r.title === "Put off");
  assert.equal(putOff?.deferred, true);

  const done = (await page.evaluate(() => window.tasks.view({ tab: "done" }))) as View;
  assert.deepEqual(titles(done), { [`done:${today}`]: ["Already done"] }, "in today's group (Batch 12, item 5)");
  const review = (await page.evaluate(() => window.tasks.view({ tab: "review" }))) as View;
  assert.deepEqual(titles(review), { waiting: [], finished: [] });
  assert.equal(review.reviewCount, 0);

  await assert.rejects(page.evaluate(() => window.tasks.view({ tab: "projects" } as never)), /isn't a list/);
});

test("a second copy started hidden on the same data folder leaves the first copy's window as it is", async (t) => {
  const { app, folder } = await launchApp(t);
  // With its window closed, showing the window would make a new one: that is what to watch for.
  await app.evaluate(({ app: electronApp, BrowserWindow }) => {
    const seen: unknown[] = [];
    (globalThis as unknown as { seen: unknown[] }).seen = seen;
    electronApp.on("second-instance", (_e, _argv, _cwd, data) => void seen.push(data));
    for (const w of BrowserWindow.getAllWindows()) w.destroy();
  });
  const second = spawn(ELECTRON, [ONE_SCALE, ROOT], { env: { ...childEnv(folder), TASKS_HIDDEN: "1" }, stdio: "ignore" });
  const code = await new Promise<number | null>((resolve) => second.on("exit", resolve));
  assert.equal(code, 0, "the second copy leaves at once");
  const seen = await eventually(
    () => app.evaluate(() => {
      const s = (globalThis as unknown as { seen: unknown[] }).seen;
      return s.length > 0 ? s : null;
    }),
    5_000,
    "the first copy to hear of the second",
  );
  assert.deepEqual(seen, [{ hidden: true }]);
  // Give the app's own handler the same moment, then look.
  await new Promise((resolve) => setTimeout(resolve, 300));
  const windows = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((w) => ({ visible: w.isVisible(), focused: w.isFocused() })),
  );
  assert.deepEqual(windows, [], "no window made, shown or focused");
});

test("a page other than the app's own gets no answer, even with the app's bridge", async (t) => {
  const { app, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Call the plumber" }) });
  const other = join(scratchFolder(t), "other.html");
  writeFileSync(other, "<!doctype html><title>Other</title><p>Not the app's page.</p>");
  const answers = await app.evaluate(
    async ({ BrowserWindow }, { preload, page }) => {
      // Its own in-memory session, so it writes nothing in the app's data folder.
      const w = new BrowserWindow({ show: false, webPreferences: { preload, contextIsolation: true, sandbox: true, partition: "another-page" } });
      try {
        await w.loadFile(page);
        const ask = (call: string) =>
          w.webContents.executeJavaScript(`${call}.then(() => "answered", (e) => "refused: " + e.message)`) as Promise<string>;
        return [
          await ask("window.tasks.view({ tab: 'tasks', whose: 'all', showDeferred: false })"),
          await ask("window.tasks.detail(1)"),
          await ask("window.tasks.change({ op: 'add', task: { title: 'Sneaked in' } })"),
        ];
      } finally {
        w.destroy();
      }
    },
    { preload: join(ROOT, "dist", "preload.cjs"), page: other },
  );
  assert.equal(answers.length, 3);
  for (const answer of answers) assert.match(answer, /^refused: .*Not the app's own window/);
  assert.deepEqual(store.listTasks(CLI).map((x) => x.title), ["Call the plumber"], "nothing was added");
});

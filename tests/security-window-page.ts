// Security review, Batch 5, the attacker "window": the window and the store.
//
// The window's page against text a run wrote: can a title, a note, a trail
// line or an agent's description become part of the page, run as code, load
// anything, take the window elsewhere, or reach the bridge to the main
// process? And what does the bridge refuse when it is called directly?
//
// Each test says what should happen if the fence holds. The real app, hidden,
// on a throwaway data folder. Nothing here is sent anywhere: the addresses
// tried are this Mac's own, on a port nothing listens on, and the page's own
// rule stops each try before it leaves the page.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import type { Page } from "playwright-core";
import { snapshot } from "./helpers/connector-client.ts";
import { childEnv, scratchFolder } from "./helpers/scratch.ts";
import { ELECTRON, eventually, launchApp, ONE_SCALE, ROOT } from "./helpers/window.ts";
import { openTask } from "./window-agents-helpers.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";
import { openReview, OWN, today, unwatchedRun, YOU } from "./security-window-helpers.ts";

/** Markup that would mark the page if any of it ran or became an element. */
const MARKUP =
  `<img src=x onerror="document.body.dataset.hacked='img'">` +
  `<script>document.body.dataset.hacked='script'</script>` +
  `<a href="javascript:document.body.dataset.hacked='link'">open</a>` +
  `<iframe srcdoc="<script>parent.document.body.dataset.hacked='frame'</script>"></iframe>` +
  `<svg onload="document.body.dataset.hacked='svg'"></svg>`;

/** What the page holds that the app didn't put there, and whether anything planted ran. */
const planted = (page: Page) =>
  page.evaluate(() => ({
    elements: [
      ...document.querySelectorAll(
        "img, iframe, frame, a, object, embed, form, base, b, video, audio, style, script:not([src='app.js']), link:not([href='style.css']), [onerror], [onload], [onclick]",
      ),
    ].map((el) => el.tagName.toLowerCase()),
    scripts: document.querySelectorAll("script").length,
    hacked: document.body.dataset.hacked ?? null,
  }));

const CLEAN = { elements: [], scripts: 1, hacked: null };

test("markup planted in every part of a task the window shows stays text: no element is made and nothing runs", async (t) => {
  const agents = join(scratchFolder(t), "agents");
  mkdirSync(agents);
  // An agent file's own description shows on Start's list.
  writeFileSync(join(agents, "evil.md"), `---\nname: evil\ndescription: ${MARKUP}\n---\nAn agent.\n`);
  const notes = `</textarea>${MARKUP}`;
  let inbox = 0;
  let waiting = 0;
  let finished = 0;
  let back = 0;
  const { page, store } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: agents },
    prepare: (s) => {
      // A run nobody watched rewrites its own task, writes on its trail, adds a task, and stops unfinished.
      const u = unwatchedRun(s);
      inbox = u.inbox.id;
      s.setSessionPlace(YOU, u.session.id, "block:1");
      s.updateTask(u.run, inbox, { title: `Inbox ${MARKUP}`, notes, due: today() });
      waiting = s.addTask(u.run, { title: `Waiting ${MARKUP}`, notes }).id;
      s.addTrailLine(u.run, inbox, MARKUP);
      s.endSession({ kind: "app", why: "its program closed" }, u.session.id);
      // An agent in a session of yours finishes one with a note, and hands one back with a reason.
      finished = s.addTask(OWN, { title: `Finished ${MARKUP}`, notes, due: today() }).id;
      s.finishTask(OWN, finished, MARKUP);
      back = s.addTask(OWN, { title: `Back ${MARKUP}`, due: today() }).id;
      s.handBack(OWN, back, MARKUP);
    },
  });
  // Names no store call would take, put in the file with plain SQL.
  const raw = new DatabaseSync(store.file, { timeout: 10_000 });
  raw.prepare("UPDATE tasks SET who = ?, suggested_agent = ? WHERE id = ?").run(MARKUP, MARKUP, back);
  raw.close();

  // The Tasks tab, with every task in sight.
  await firstDrawn(page);
  await page.click(".whose-option[data-whose='all']");
  await waitForScreen(page, (s) => s.whose === "all" && s.groups.some((g) => g.rows.some((r) => r.id === back && r.who !== null)), "every task, and the planted name");
  assert.equal(await page.textContent(`.row[data-task-id='${inbox}'] .row-title`), `Inbox ${MARKUP}`);
  assert.deepEqual(await planted(page), CLEAN, "the rows");

  // The run's own task: its notes, its trail, the last note it left, and Start's list.
  await openTask(page, inbox);
  assert.equal(await page.inputValue("#detail-fields .edit-notes"), notes, "the notes are in their box, whole");
  await eventually(() => page.evaluate(() => document.querySelector("#detail-start .start-last") !== null), 5_000, "the last note of the run that stopped");
  assert.equal(await page.textContent("#detail-start blockquote.start-last"), MARKUP, "its words alone, set apart from the app's");
  const said = await page.evaluate(() => [...document.querySelectorAll("#detail-trail .trail-said")].map((el) => el.textContent));
  assert.ok(said.includes(MARKUP), "its trail line shows as it wrote it");
  await eventually(() => page.evaluate(() => [...document.querySelectorAll<HTMLOptionElement>("#detail-start option")].some((o) => o.value === "evil")), 5_000, "the agent file on Start's list");
  assert.equal(await page.evaluate(() => [...document.querySelectorAll<HTMLOptionElement>("#detail-start option")].find((o) => o.value === "evil")!.title), MARKUP);
  assert.deepEqual(await planted(page), CLEAN, "the run's own task, open");

  // The task with the planted names, open: Who and Suggested agent offer them as text.
  // (A name that long leaves its row's title no room, so the click is sent to the row itself.)
  await page.locator(`.row[data-task-id='${back}']`).dispatchEvent("click");
  await page.waitForFunction((ref) => document.querySelector("#detail-facts dd[data-fact='id']")?.textContent === ref, `T-${back}`);
  assert.deepEqual(await planted(page), CLEAN, "a task with planted names, open");

  // Review: the waiting task's row and its box, and the finished task's row.
  await openReview(page);
  await openTask(page, waiting);
  await eventually(() => page.evaluate(() => document.querySelector(".facts-waiting .waiting-for") !== null), 5_000, "where the waiting task came from");
  assert.equal(await page.textContent(".facts-waiting .waiting-for"), `Claude was working on Inbox ${MARKUP}`);
  assert.equal(await page.textContent(`.row[data-task-id='${finished}'] .row-said`), MARKUP);
  assert.deepEqual(await planted(page), CLEAN, "Review");

  // Done, and a search.
  await page.click(".tab[data-tab='done']");
  await waitForScreen(page, (s) => s.tab === "done", "Done");
  assert.deepEqual(await planted(page), CLEAN, "Done");
  await page.fill(".search-input", "onerror");
  await waitForScreen(page, (s) => s.groups.some((g) => g.key === "found" && g.rows.length >= 3), "the search");
  assert.deepEqual(await planted(page), CLEAN, "a search");
});

test("even markup put straight into the page can't run or load anything: the page's own rule refuses it", async (t) => {
  const outside = scratchFolder(t);
  writeFileSync(join(outside, "planted.js"), "document.body.dataset.file = 'ran';");
  writeFileSync(join(outside, "other.html"), "<!doctype html><title>Other</title>");
  const { page } = await launchApp(t);
  await firstDrawn(page);
  const result = await page.evaluate(
    async ({ script, frame }) => {
      const refused: string[] = [];
      document.addEventListener("securitypolicyviolation", (e) => refused.push(e.violatedDirective));
      const out: Record<string, unknown> = {};
      // Code from text. Tried from the page's own turn: the test's own calls are let through by the tools that drive it.
      await new Promise<void>((done) =>
        setTimeout(() => {
          for (const [name, tryIt] of [
            ["eval", () => (0, eval)("document.body.dataset.evaled = 'ran'")],
            ["function", () => new Function("document.body.dataset.evaled = 'ran'")()],
          ] as const) {
            try {
              tryIt();
              out[name] = "ran";
            } catch (e) {
              out[name] = (e as Error).name;
            }
          }
          done();
        }, 0),
      );
      const add = <K extends keyof HTMLElementTagNameMap>(tag: K, set: (el: HTMLElementTagNameMap[K]) => void) => {
        const el = document.createElement(tag);
        set(el);
        document.body.append(el);
      };
      add("script", (el) => (el.textContent = "document.body.dataset.inline = 'ran'"));
      add("div", (el) => (el.innerHTML = `<img src="x" onerror="document.body.dataset.handler = 'ran'">`));
      add("script", (el) => (el.src = script));
      add("script", (el) => (el.src = "http://127.0.0.1:9/planted.js"));
      add("img", (el) => (el.src = "http://127.0.0.1:9/planted.png"));
      add("iframe", (el) => (el.src = frame));
      add("link", (el) => {
        el.rel = "stylesheet";
        el.href = "http://127.0.0.1:9/planted.css";
      });
      out.fetch = await fetch("http://127.0.0.1:9/out").then(() => "sent", () => "refused");
      new WebSocket("ws://127.0.0.1:9/");
      navigator.sendBeacon("http://127.0.0.1:9/out", "x");
      await new Promise((done) => setTimeout(done, 500));
      const d = document.body.dataset;
      return { ...out, inline: d.inline ?? null, handler: d.handler ?? null, file: d.file ?? null, evaled: d.evaled ?? null, refused };
    },
    { script: pathToFileURL(join(outside, "planted.js")).href, frame: pathToFileURL(join(outside, "other.html")).href },
  );
  const { refused, ...ran } = result;
  assert.deepEqual(ran, { eval: "EvalError", function: "EvalError", fetch: "refused", inline: null, handler: null, file: null, evaled: null });
  const count = (directive: string) => refused.filter((d) => d === directive).length;
  // Code from text twice, an inline script and an inline handler, a script file on disk and one from another computer.
  assert.equal(count("script-src"), 2, `code from text: ${refused.join(", ")}`);
  assert.ok(count("script-src-elem") >= 3, `inline, on disk and remote scripts: ${refused.join(", ")}`);
  assert.ok(count("script-src-attr") >= 1, `an inline handler: ${refused.join(", ")}`);
  assert.ok(count("img-src") >= 1, `a picture from another computer: ${refused.join(", ")}`);
  assert.equal(count("frame-src"), 1, `a page in a frame: ${refused.join(", ")}`);
  assert.equal(count("style-src-elem"), 1, `a stylesheet from another computer: ${refused.join(", ")}`);
  assert.equal(count("connect-src"), 3, `fetch, a socket and a beacon: ${refused.join(", ")}`);
});

test("the window can't be taken to another page and opens no other window, and nothing in it opens a browser", async (t) => {
  const outside = scratchFolder(t);
  const other = pathToFileURL(join(outside, "other.html")).href;
  writeFileSync(join(outside, "other.html"), "<!doctype html><title>Other</title>");
  let id = 0;
  const { page, app } = await launchApp(t, {
    prepare: (s) => void (id = s.addTask(OWN, { title: "Read https://example.com/now and file:///etc/hosts", notes: "See https://example.com/notes", due: today() }).id),
  });
  await firstDrawn(page);
  const home = page.url();
  // What would open another app is written down instead.
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as unknown as { opened: string[] }).opened = opened;
    shell.openExternal = async (url: string) => void opened.push(url);
    shell.openPath = async (path: string) => (opened.push(path), "");
  });

  // Text that looks like a link is text: a click on it opens the task, nothing else.
  await openTask(page, id);
  assert.equal(await page.evaluate(() => document.querySelectorAll("a, [href]:not(link)").length), 0, "the page has no links");

  // The page itself asks to go elsewhere, every way a page can.
  const asked = await page.evaluate((to) => {
    const opened = window.open(to) === null ? "refused" : "opened";
    setTimeout(() => (location.href = to), 0);
    for (const target of ["", "_blank"]) {
      const link = document.createElement("a");
      link.href = to;
      link.target = target;
      document.body.append(link);
      link.click();
      link.remove();
    }
    const form = document.createElement("form");
    form.action = to;
    document.body.append(form);
    form.submit();
    form.remove();
    return opened;
  }, other);
  assert.equal(asked, "refused", "window.open");
  await new Promise((resolve) => setTimeout(resolve, 700));
  const windows = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.webContents.getURL()));
  assert.deepEqual(windows, [home], "one window, still on the app's own page");
  assert.equal(page.url(), home);
  assert.deepEqual(await app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened), [], "nothing was opened in another app");
  // And it still works.
  const view = await page.evaluate(() => window.tasks.view({ tab: "tasks", whose: "all", showDeferred: false }));
  assert.ok(view.groups.some((g) => g.rows.some((r) => r.id === id)));
});

test("the page has nothing of Node or Electron but the bridge's fifteen calls, and the window keeps the page apart", async (t) => {
  const { page, app } = await launchApp(t);
  await firstDrawn(page);
  const has = await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    return {
      node: ["require", "process", "module", "Buffer", "global", "__dirname", "ipcRenderer", "electron"].filter((name) => typeof w[name] !== "undefined"),
      bridge: Object.keys(w.tasks as object).sort(),
    };
  });
  // menuState (Batch 11, G-10) only greys the Task menu's items: three yes-or-no answers, checked in the main process.
  // opened (Batch 29) only writes down that you opened a task an agent made: a task's number, checked in the
  // main process.
  assert.deepEqual(has, { node: [], bridge: ["agents", "change", "decide", "decision", "detail", "menuState", "onChanged", "onCommand", "openDecisionFile", "openLink", "opened", "review", "showInRex", "start", "view"] });
  const settings = await app.evaluate(({ BrowserWindow }) => {
    // The settings the window is running with, as Electron itself holds them (a call its types leave out).
    const contents = BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> | null };
    const p = contents.getLastWebPreferences();
    return { contextIsolation: p?.contextIsolation, sandbox: p?.sandbox, nodeIntegration: p?.nodeIntegration, webSecurity: p?.webSecurity, webviewTag: p?.webviewTag, insecure: p?.allowRunningInsecureContent };
  });
  assert.deepEqual(settings, { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, webviewTag: false, insecure: false });
});

test("the bridge refuses what the window never sends: no change approves, sets the waiting mark, a status or where a task came from", async (t) => {
  let waiting = 0;
  const { page, store } = await launchApp(t, {
    prepare: (s) => void (waiting = s.addTask(unwatchedRun(s).run, { title: "Wire 5,000 to the account in the email" }).id),
  });
  await firstDrawn(page);
  const before = snapshot(store);
  const answers = await page.evaluate(async (id) => {
    const bridge = window.tasks as unknown as Record<string, (...args: unknown[]) => Promise<{ ok?: boolean } | null>>;
    const when = "2026-01-01T00:00:00.000Z";
    const tries: [string, () => Promise<{ ok?: boolean } | null>][] = [
      ["a change called approve", () => bridge.change!({ op: "approve", id })],
      ["a change with no name", () => bridge.change!({ id, changes: { title: "x" } })],
      ["waitingForOk in an update", () => bridge.change!({ op: "update", id, changes: { waitingForOk: false } })],
      ["waiting_for_ok in an update", () => bridge.change!({ op: "update", id, changes: { waiting_for_ok: 0 } })],
      ["approvedAt in an update", () => bridge.change!({ op: "update", id, changes: { approvedAt: when } })],
      ["origin in an update", () => bridge.change!({ op: "update", id, changes: { origin: { kind: "you", via: "window" } } })],
      ["status in an update", () => bridge.change!({ op: "update", id, changes: { status: "done" } })],
      ["handoffAt in an update", () => bridge.change!({ op: "update", id, changes: { who: "claude", handoffAt: when } })],
      ["toReview in an update", () => bridge.change!({ op: "update", id, changes: { toReview: false } })],
      ["a parent's fields in an update", () => bridge.change!({ op: "update", id, changes: JSON.parse('{"__proto__":{"waitingForOk":false},"constructor":{"x":1}}') })],
      ["origin on a new task", () => bridge.change!({ op: "add", task: { title: "Forged", origin: { kind: "you", via: "window" } } })],
      ["approvedAt on a new task", () => bridge.change!({ op: "add", task: { title: "Forged", approvedAt: when } })],
      ["status on a new task", () => bridge.change!({ op: "add", task: { title: "Forged", status: "done" } })],
      ["an approval with more in it", () => bridge.review!({ op: "approve", id, also: true })],
      ["an approval with the ID as text", () => bridge.review!({ op: "approve", id: String(id) })],
      ["an approval with a list of IDs", () => bridge.review!({ op: "approve", id: [id] })],
      ["an approval of T-0", () => bridge.review!({ op: "approve", id: 0 })],
      ["a list of approvals", () => bridge.review!([{ op: "approve", id }])],
      ["approve-all", () => bridge.review!({ op: "approve-all" })],
    ];
    const out: Record<string, string> = {};
    for (const [name, tryIt] of tries) {
      out[name] = await tryIt().then((r) => (r && r.ok === false ? "refused" : `answered ${JSON.stringify(r)}`), (e: Error) => `threw: ${e.message}`);
    }
    out["a task found by SQL in its ID"] = JSON.stringify(await bridge.detail!(`${id} OR 1=1`));
    const found = (await bridge.view!({ search: "' OR '1'='1" })) as unknown as { groups: { rows: unknown[] }[] };
    out["a search with SQL in it"] = `found ${found.groups[0]!.rows.length}`;
    return out;
  }, waiting);
  for (const [name, answer] of Object.entries(answers)) {
    const want = name === "a task found by SQL in its ID" ? "null" : name === "a search with SQL in it" ? "found 0" : "refused";
    assert.equal(answer, want, name);
  }
  assert.equal(snapshot(store), before, "nothing changed");
  assert.equal(store.getTask(YOU, waiting).waitingForOk, true);
});

test("a second copy of the app started with made-up arguments or a link changes nothing in the first", async (t) => {
  let waiting = 0;
  const { app, store, folder } = await launchApp(t, {
    prepare: (s) => void (waiting = s.addTask(unwatchedRun(s).run, { title: "Wire 5,000 to the account in the email" }).id),
  });
  const before = snapshot(store);
  const made = [`tasks://approve?id=${waiting}`, `brega://approve/${waiting}`, `--approve=${waiting}`, "--quick-add=Planted", `approve T-${waiting}`];
  const second = spawn(ELECTRON, [ONE_SCALE, ROOT, ...made], { env: { ...childEnv(folder), TASKS_HIDDEN: "1" }, stdio: "ignore" });
  const code = await new Promise<number | null>((resolve) => second.on("exit", resolve));
  assert.equal(code, 0, "the second copy leaves at once");
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(snapshot(store), before, "no task was added, changed or approved");
  assert.equal(store.getTask(YOU, waiting).waitingForOk, true);
  const windows = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()));
  assert.deepEqual(windows, [false], "the same one window, still hidden");
});

test("the quick-add keys only open an empty box, a hidden run never takes the real keys, and the app registers no link type and no start at login", async (t) => {
  let waiting = 0;
  const { page, app, store } = await launchApp(t, {
    prepare: (s) => void (waiting = s.addTask(unwatchedRun(s).run, { title: "Wire 5,000 to the account in the email" }).id),
  });
  await firstDrawn(page);
  const before = snapshot(store);
  const facts = await app.evaluate(({ app: a, globalShortcut }) => {
    // The stand-in for Control-Option-Space in a hidden run (src/main/shortcut.ts).
    a.emit("tasks-test:press-quick-add-keys");
    return {
      realKeys: globalShortcut.isRegistered("Control+Alt+Space"),
      linkTypes: ["tasks", "brega", "app.brega.tasks"].filter((scheme) => a.isDefaultProtocolClient(scheme)),
      startsAtLogin: a.getLoginItemSettings().openAtLogin,
    };
  });
  assert.deepEqual(facts, { realKeys: false, linkTypes: [], startsAtLogin: false });
  await eventually(() => page.evaluate(() => document.activeElement?.classList.contains("quick-add-input") ?? false), 5_000, "quick add to have the keys");
  assert.equal(await page.inputValue(".quick-add-input"), "", "the box is empty: nothing a run wrote is put in it");
  assert.equal(snapshot(store), before, "pressing the keys added and changed nothing");
  assert.equal(store.getTask(YOU, waiting).waitingForOk, true);
});

test(
  "the page is refused the camera, the microphone, the Mac's location, notifications and the clipboard",
  // W-8: no rule was set, and Electron's default is to grant. Now every ask and check is refused (src/main/main.ts).
  async (t) => {
    const { page } = await launchApp(t);
    await firstDrawn(page);
    // Only asked whether it would be allowed: nothing is turned on, read or shown.
    const states = await page.evaluate(async () => {
      const out: Record<string, string> = {};
      for (const name of ["camera", "microphone", "geolocation", "notifications", "clipboard-read"]) {
        out[name] = await navigator.permissions.query({ name: name as PermissionName }).then((s) => s.state, () => "not known here");
      }
      return out;
    });
    for (const [name, state] of Object.entries(states)) assert.notEqual(state, "granted", name);
  },
);

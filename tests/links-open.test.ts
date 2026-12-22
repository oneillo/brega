// Opening a link in a task's notes (Batch 9, item 8), in the main process.
// Every open goes through the stand-in for `open` (helpers/launch-standins.ts),
// which only writes down its arguments: no test opens a browser, Corillo or
// a file. Corillo is a throwaway folder here, or none.
//
// What is tried: each kind opens the way it should (a page in the browser, a
// Markdown file in Corillo or else the Mac's own app, any other document in
// the Mac's own app), the arguments go as a list and never through a shell,
// and nothing opens that isn't a link in the notes now, of a task not
// waiting for the person's OK, to a file that may still open at the click.
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { approveTask } from "../src/store/approve.ts";
import { CORILLO_APP, linkPlaces, linksOf, openLink, shownPath, type LinkPlaces } from "../src/main/links.ts";
import { TEST_ONLY } from "../src/test-settings.ts";
import { APP_NAME } from "../src/name.ts";
import type { Store } from "../src/store/index.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { scratchStore, window as YOU } from "./helpers/store-setup.ts";
import { unwatchedRun } from "./security-window-helpers.ts";

interface Setup {
  store: Store;
  home: string;
  places: LinkPlaces;
  opened: () => string[][];
  corillo: string;
}

/** A store, a home folder with documents in it, a stand-in for open, and Corillo installed (or not). */
function setUp(t: TestContext, withCorillo = true): Setup {
  const { store } = scratchStore(t);
  const home = scratchFolder(t);
  mkdirSync(join(home, "docs", "My Notes"), { recursive: true });
  writeFileSync(join(home, "docs", "spec.md"), "# Spec\n");
  writeFileSync(join(home, "docs", "My Notes", "plan for 2027.md"), "# Plan\n");
  writeFileSync(join(home, "docs", "report.pdf"), "%PDF-1.4\n");
  const corillo = join(home, "Applications", "Corillo.app");
  if (withCorillo) mkdirSync(corillo, { recursive: true });
  const stand = standIns(t);
  const places: LinkPlaces = { home, corillo: withCorillo ? corillo : null, open: () => stand.open };
  return { store, home, places, corillo, opened: () => stand.openCalls().map((c) => c.args) };
}

const NOTES = (home: string) =>
  [
    "Review the spec and leave comments.",
    "~/docs/spec.md",
    `${home}/docs/report.pdf`,
    "~/docs/My Notes/plan for 2027.md",
    "Background: https://example.com/guide?x=1 and http://example.org/old.",
  ].join("\n");

test("each kind opens its own way: a page in the browser, Markdown in Corillo, any other document in the Mac's own app", async (t) => {
  const { store, home, places, corillo, opened } = setUp(t);
  const task = store.addTask(YOU, { title: "Review the spec", notes: NOTES(home) });
  const links = linksOf(task, places);
  assert.deepEqual(
    links.map((l) => [l.kind, l.target, l.shown, l.app, l.ownLine]),
    [
      ["file", join(home, "docs", "spec.md"), "~/docs/spec.md", "Corillo", true],
      ["file", join(home, "docs", "report.pdf"), "~/docs/report.pdf", null, true],
      ["file", join(home, "docs", "My Notes", "plan for 2027.md"), "~/docs/My Notes/plan for 2027.md", "Corillo", true],
      ["web", "https://example.com/guide?x=1", "https://example.com/guide?x=1", null, false],
      ["web", "http://example.org/old", "http://example.org/old", null, false],
    ],
  );
  for (const link of links) assert.deepEqual(await openLink(store, task.id, link.target, places), { ok: true }, link.target);
  assert.deepEqual(opened(), [
    ["-a", corillo, join(home, "docs", "spec.md")],
    [join(home, "docs", "report.pdf")],
    ["-a", corillo, join(home, "docs", "My Notes", "plan for 2027.md")],
    ["-u", "https://example.com/guide?x=1"],
    ["-u", "http://example.org/old"],
  ]);
});

test("without Corillo, a Markdown file opens in the Mac's own app for Markdown", async (t) => {
  const { store, home, places, opened } = setUp(t, false);
  const task = store.addTask(YOU, { title: "Read it", notes: "~/docs/spec.md" });
  assert.equal(linksOf(task, places)[0]!.app, null);
  assert.deepEqual(await openLink(store, task.id, join(home, "docs", "spec.md"), places), { ok: true });
  assert.deepEqual(opened(), [[join(home, "docs", "spec.md")]]);
});

test("the arguments go to open as a list, never through a shell: a path full of shell marks is one argument, and nothing runs", async (t) => {
  const { store, home, places, opened } = setUp(t);
  const name = "a $(touch pwned) `touch pwned2`; rm -rf x & | > y.pdf";
  writeFileSync(join(home, name), "%PDF\n");
  const task = store.addTask(YOU, { title: "Odd name", notes: `~/${name}` });
  const [link] = linksOf(task, places);
  assert.ok(link, "the file is a link");
  assert.deepEqual(await openLink(store, task.id, link.target, places), { ok: true });
  assert.deepEqual(opened(), [[join(home, name)]]);
  for (const made of ["pwned", "pwned2", "y.pdf"]) {
    assert.ok(!existsSync(join(home, made)) && !existsSync(join(process.cwd(), made)), `${made} wasn't made`);
  }
});

test("a task waiting for the person's OK has no links, and opens none, until the person approves it", async (t) => {
  const { store, home, places, opened } = setUp(t);
  const { run } = unwatchedRun(store);
  const waiting = store.addTask(run, { title: "Read this", notes: "https://example.com/phish\n~/docs/spec.md" });
  assert.equal(waiting.waitingForOk, true);
  assert.deepEqual(linksOf(waiting, places), []);
  for (const target of ["https://example.com/phish", join(home, "docs", "spec.md")]) {
    const answer = await openLink(store, waiting.id, target, places);
    assert.deepEqual(answer, { ok: false, code: "invalid", message: "This task waits for your OK. Its links work once you approve it." });
  }
  assert.deepEqual(opened(), []);

  const approved = approveTask(store, YOU, waiting.id);
  assert.equal(linksOf(approved, places).length, 2, "approved, its links work");
  assert.deepEqual(await openLink(store, waiting.id, "https://example.com/phish", places), { ok: true });
  assert.deepEqual(opened(), [["-u", "https://example.com/phish"]]);
});

test("nothing opens that isn't a link in the task's notes now, whatever the window sends", async (t) => {
  const { store, home, places, opened } = setUp(t);
  const task = store.addTask(YOU, { title: "Read the guide", notes: "https://example.com/guide\n~/docs/spec.md" });
  const other = store.addTask(YOU, { title: "Elsewhere", notes: "https://example.com/other" });
  const refused = [
    "https://evil.example/",
    "https://example.com/other",
    "/Applications/Calculator.app",
    "/System/Applications/Utilities/Terminal.app",
    "/etc/hosts",
    join(home, "docs", "report.pdf"),
    "file:///etc/hosts",
    "javascript:alert(1)",
    "-a",
    "https://example.com/guide/",
  ];
  for (const target of refused) {
    const answer = await openLink(store, task.id, target, places);
    assert.deepEqual(answer, { ok: false, code: "invalid", message: "That link isn't in the task's notes any more." }, target);
  }
  // A link of another task, sent with this one's ID.
  assert.equal((await openLink(store, task.id, "https://example.com/other", places)).ok, false);
  assert.equal((await openLink(store, other.id, "https://example.com/other", places)).ok, true);

  // Notes changed since they were drawn: the old link is gone.
  store.updateTask(YOU, task.id, { notes: "Nothing to open now." });
  for (const target of ["https://example.com/guide", join(home, "docs", "spec.md")]) {
    assert.equal((await openLink(store, task.id, target, places)).ok, false, target);
  }
  // Mis-shaped calls.
  for (const [id, target] of [[0, "https://example.com/guide"], ["1", "https://example.com/guide"], [task.id, ""], [task.id, 42], [task.id, ["https://example.com/guide"]], [999, "https://example.com/guide"]] as const) {
    assert.equal((await openLink(store, id, target, places)).ok, false, JSON.stringify([id, target]));
  }
  assert.deepEqual(opened(), [["-u", "https://example.com/other"]]);
});

test("a file is checked again at the click: one deleted, set to run, or swapped for a link or an app since the notes were drawn stays shut", async (t) => {
  const { store, home, places, opened } = setUp(t);
  const files = ["gone.md", "runs.md", "swapped.md", "app.md"].map((name) => join(home, "docs", name));
  for (const file of files) writeFileSync(file, "# fine when drawn\n");
  const task = store.addTask(YOU, { title: "Four files", notes: files.join("\n") });
  assert.equal(linksOf(task, places).length, 4, "all four were links when the notes were drawn");

  const [gone, runs, swapped, app] = files as [string, string, string, string];
  rmSync(gone);
  chmodSync(runs, 0o755);
  rmSync(swapped);
  symlinkSync("/System/Applications/Calculator.app", swapped);
  renameSync(app, `${app}.old`);
  mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });

  const said = [];
  for (const file of files) said.push((await openLink(store, task.id, file, places)) as { ok: false; message: string });
  assert.deepEqual(
    said.map((a) => a.message),
    [
      "Can't find gone.md. It may have moved.", // Batch 10, F-30: a file gone may have only moved.
      `${APP_NAME} won't open runs.md: it is set to run as a program.`,
      `${APP_NAME} won't open swapped.md: it is a link to another file.`,
      `${APP_NAME} won't open app.md: it is a folder, or an app.`,
    ],
  );
  assert.deepEqual(opened(), [], "nothing was opened");
});

test("a path to a kind that could run is never a link, so it gets no button either", (t) => {
  const { store, home, places } = setUp(t);
  for (const name of ["Install.pkg", "run.command", "page.html", "Site.webloc"]) writeFileSync(join(home, name), "x");
  mkdirSync(join(home, "Thing.app"));
  const task = store.addTask(YOU, {
    title: "Mixed",
    notes: ["~/Install.pkg", "~/run.command", "~/page.html", "~/Site.webloc", "~/Thing.app", "~/docs", "~/docs/spec.md"].join("\n"),
  });
  assert.deepEqual(
    linksOf(task, places).map((l) => l.shown),
    ["~/docs/spec.md"],
  );
});

test("under the test runner, Corillo and ~ are only the test's own, and open only a stand-in", (t) => {
  const corillo = scratchFolder(t);
  const env = { HOME: "/Users/nobody", NODE_TEST_CONTEXT: "child" };
  assert.equal(linkPlaces(env).corillo, null, `not ${CORILLO_APP}, even where it is installed`);
  assert.equal(linkPlaces(env).home, null, "~ names nothing, so no test looks at the person's own files");
  assert.equal(linkPlaces({ ...env, [TEST_ONLY.linksHome]: corillo }).home, corillo);
  assert.equal(linkPlaces({ ...env, [TEST_ONLY.corillo]: corillo }).corillo, corillo);
  assert.equal(linkPlaces({ ...env, [TEST_ONLY.corillo]: join(corillo, "missing.app") }).corillo, null, "a Corillo that isn't there isn't used");
  assert.throws(() => linkPlaces(env).open(), /stand-in for open/);
});

test("with no stand-in for open, a click is refused in plain words and nothing opens", async (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(YOU, { title: "Page", notes: "https://example.com/" });
  const places = linkPlaces({ HOME: "/Users/nobody", NODE_TEST_CONTEXT: "child" });
  const answer = await openLink(store, task.id, "https://example.com/", places);
  assert.equal(answer.ok, false);
  assert.match((answer as { message: string }).message, /stand-in for open/);
});

test("a path in the person's home folder is shown with ~, and nothing else of it is left out", () => {
  assert.equal(shownPath("/Users/someone/docs/spec.md", "/Users/someone"), "~/docs/spec.md");
  assert.equal(shownPath("/Users/someone/docs/spec.md", "/Users/someone/"), "~/docs/spec.md");
  assert.equal(shownPath("/Users/someoneelse/spec.md", "/Users/someone"), "/Users/someoneelse/spec.md");
  assert.equal(shownPath("/etc/x.md", "/Users/someone"), "/etc/x.md");
});

test("whatever goes wrong while finding the links, the task still opens: its notes have no links, and nothing else changes", (t) => {
  const { places } = setUp(t);
  const task = { notes: "~/docs/spec.md\nhttps://example.com/guide", waitingForOk: false };
  assert.equal(linksOf(task, places).length, 2);
  // A home that isn't a folder's name makes the finder fail on the first path.
  const broken: LinkPlaces = { ...places, home: 5 as unknown as string };
  const quiet = t.mock.method(console, "error", () => undefined);
  assert.deepEqual(linksOf(task, broken), [], "no links, and no fault for the window");
  assert.equal(quiet.mock.callCount(), 1, "the fault is written down for whoever reads the app's log");
});

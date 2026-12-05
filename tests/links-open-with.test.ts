// A file set to open in an app of its own is refused (Batch 17, item 5, Batch 9's F11).
// Get Info's "Open with" keeps a file's own choice of app on the file, as the
// attribute com.apple.LaunchServices.OpenWith, and `open <path>` follows it. So a
// document of a kind on the list could be sent to some other app. Before a
// file goes to `open`, Brega looks for that choice and, if it is there,
// refuses in plain words. A Markdown file sent to Corillo by name doesn't
// follow it, so that is unchanged.
//
// Each file is a throwaway one, the choice written on it with the Mac's own
// xattr. Every open goes to the stand-in, which only writes down its arguments.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { hasOwnApp, OPEN_WITH, XATTR } from "../src/links/files.ts";
import { cantCheckWords, linksOf, openLink, OWN_APP_WORDS, type LinkPlaces } from "../src/main/links.ts";
import { APP_NAME } from "../src/name.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { scratchStore, window as YOU } from "./helpers/store-setup.ts";

/** Write the choice of app on a file, as Get Info does (the value is the app's; any value is a choice). */
const chooseApp = (file: string) => execFileSync(XATTR, ["-w", OPEN_WITH, "made-up app", file]);

function setUp(t: TestContext, withCorillo: boolean) {
  const { store } = scratchStore(t);
  const home = scratchFolder(t);
  mkdirSync(join(home, "Documents"));
  const corillo = join(home, "Corillo.app");
  if (withCorillo) mkdirSync(corillo);
  const stand = standIns(t);
  const places: LinkPlaces = { home, corillo: withCorillo ? corillo : null, open: () => stand.open };
  return { store, home, corillo, places, opened: () => stand.openCalls().map((c) => c.args) };
}

test("the refusal's words", () => {
  assert.equal(OWN_APP_WORDS, `This file is set to open in an app of its own, so ${APP_NAME} won't open it. Open it from Finder.`);
  // When the Mac gives no answer, it says what happened: the check failed, not the file (review B17-R6).
  assert.equal(cantCheckWords("lease.pdf"), `${APP_NAME} couldn't check how lease.pdf is set to open, so it won't open it. Open it from Finder.`);
});

test("when the Mac gives no answer about the file's app, it isn't opened, and the words say the check failed, not that the file can't be read (review B17-R6)", async (t) => {
  const { store, home, places, opened } = setUp(t, true);
  const file = join(home, "Documents", "lease.pdf");
  writeFileSync(file, "%PDF-1.4\n");
  const task = store.addTask(YOU, { title: "Read the lease", notes: "~/Documents/lease.pdf" });
  const noAnswer: LinkPlaces = { ...places, xattr: join(home, "no-such-program") };
  assert.deepEqual(await openLink(store, task.id, file, noAnswer), { ok: false, code: "invalid", message: cantCheckWords("lease.pdf") });
  assert.deepEqual(opened(), [], "open was never called");
});

test("a file set to open in an app of its own still gets its button, is refused at the click, and open is never called", async (t) => {
  const { store, home, places, opened } = setUp(t, true);
  const file = join(home, "Documents", "lease-2025.pdf");
  writeFileSync(file, "%PDF-1.4\n");
  chooseApp(file);
  const task = store.addTask(YOU, { title: "Read last year's lease", notes: "~/Documents/lease-2025.pdf" });
  assert.deepEqual(linksOf(task, places).map((l) => l.target), [file], "the button is there, so the person is told why at the click");
  assert.deepEqual(await openLink(store, task.id, file, places), { ok: false, code: "invalid", message: OWN_APP_WORDS });
  assert.deepEqual(opened(), [], "open was never called");
});

test("the same file without the choice opens, and so does one with only some other attribute", async (t) => {
  const { store, home, places, opened } = setUp(t, true);
  const plain = join(home, "Documents", "lease-2025.pdf");
  const marked = join(home, "Documents", "rent.csv");
  writeFileSync(plain, "%PDF-1.4\n");
  writeFileSync(marked, "month,rent\n");
  execFileSync(XATTR, ["-w", "org.example.note", "made up", marked]);
  const task = store.addTask(YOU, { title: "Two files", notes: `${plain}\n${marked}` });
  assert.deepEqual(await openLink(store, task.id, plain, places), { ok: true });
  assert.deepEqual(await openLink(store, task.id, marked, places), { ok: true });
  assert.deepEqual(opened(), [[plain], [marked]]);
});

test("a Markdown file with the choice still goes to Corillo by name; without Corillo it would go to the choice, so it is refused", async (t) => {
  const withCorillo = setUp(t, true);
  const md = join(withCorillo.home, "Documents", "lease-renewal.md");
  writeFileSync(md, "# Lease\n");
  chooseApp(md);
  const task = withCorillo.store.addTask(YOU, { title: "Comment on the lease", notes: md });
  assert.deepEqual(await openLink(withCorillo.store, task.id, md, withCorillo.places), { ok: true });
  assert.deepEqual(withCorillo.opened(), [["-a", withCorillo.corillo, md]]);

  const without = setUp(t, false);
  const md2 = join(without.home, "Documents", "lease-renewal.md");
  writeFileSync(md2, "# Lease\n");
  chooseApp(md2);
  const task2 = without.store.addTask(YOU, { title: "Comment on the lease", notes: md2 });
  assert.deepEqual(await openLink(without.store, task2.id, md2, without.places), { ok: false, code: "invalid", message: OWN_APP_WORDS });
  assert.deepEqual(without.opened(), []);
});

test("the choice is looked for at the click: written after the notes were drawn, it is still caught", async (t) => {
  const { store, home, places, opened } = setUp(t, false);
  const file = join(home, "Documents", "photo.png");
  writeFileSync(file, "png");
  const task = store.addTask(YOU, { title: "The photo", notes: file });
  assert.equal(linksOf(task, places).length, 1);
  chooseApp(file);
  assert.deepEqual(await openLink(store, task.id, file, places), { ok: false, code: "invalid", message: OWN_APP_WORDS });
  assert.deepEqual(opened(), []);
});

test("when the choice can't be looked for, the file isn't opened: the answer is 'can't tell', never 'none'", async (t) => {
  const folder = scratchFolder(t);
  const file = join(folder, "spec.txt");
  writeFileSync(file, "words\n");
  assert.equal(await hasOwnApp(file), false);
  chooseApp(file);
  assert.equal(await hasOwnApp(file), true);
  assert.equal(await hasOwnApp(file, join(folder, "no-such-program")), null, "no program to ask");
  assert.equal(await hasOwnApp(join(folder, "gone.txt")), null, "no file to ask about");
});

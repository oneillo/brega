// The copy before an update (B23-3): when an app update changes the tasks
// file's layout, the first program to open it keeps a whole copy of the file
// as it was, in the copies folder, before changing anything. A new file and a
// file already at the current layout get none. If the copy can't be made,
// nothing is changed and you are told why. The daily copies are as they
// were, and doctor names the copy (Batch 27). Every file here is made in a
// throwaway folder.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { checkCopies } from "../src/cli/doctor.ts";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { BEFORE_UPDATE_COPY, copyBeforeUpdate, CURRENT_VERSION, fileVersion, upgrade } from "../src/store/db.ts";
import { copiesFolder, openStore, StoreError } from "../src/store/index.ts";
import { childEnv, scratchFolder } from "./helpers/scratch.ts";
import { fakeClock, window } from "./helpers/store-setup.ts";

const mode = (path: string) => statSync(path).mode & 0o777;

/** A tasks file at an old layout, made on a new throwaway file, with one task titled `title`. */
function oldFile(t: TestContext, layout: number, title = "Renew the lease") {
  const folder = scratchFolder(t);
  const file = join(folder, "tasks.db");
  writeOld(file, layout, title);
  return { folder, file, copy: join(copiesFolder(folder), BEFORE_UPDATE_COPY) };
}

function writeOld(file: string, layout: number, title: string): void {
  const old = new DatabaseSync(file);
  upgrade(old, file, layout);
  old.prepare(
    `INSERT INTO tasks (title, status, origin_kind, origin_via, created_at, updated_at)
       VALUES (?, 'open', 'you', 'window', '2026-11-01T09:00:00.000Z', '2026-11-01T09:00:00.000Z')`,
  ).run(title);
  old.exec("INSERT INTO trail (task_id, at, by_kind, by_via, kind, text) VALUES (1, '2026-11-01T09:00:00.000Z', 'you', 'window', 'made', 'Made this task.')");
  assert.equal(fileVersion(old), layout);
  old.close();
}

/** A copy opened raw, as a person going back to it would: its layout and its tasks' titles. */
function readCopy(t: TestContext, path: string) {
  const raw = new DatabaseSync(path, { readOnly: true });
  t.after(() => raw.close());
  return { version: fileVersion(raw), titles: raw.prepare("SELECT title FROM tasks ORDER BY id").all().map((r) => r.title) };
}

function rawVersion(file: string): number {
  const raw = new DatabaseSync(file, { readOnly: true });
  try {
    return fileVersion(raw);
  } finally {
    raw.close();
  }
}

// The layout just before this one, whatever the newest step is (Batch 29), and older ones.
for (const layout of [...new Set([CURRENT_VERSION - 1, 7, 1])]) {
  test(`a layout-${layout} file opened by the store leaves a whole, private copy of it as it was, then is upgraded`, (t) => {
    const { folder, file, copy } = oldFile(t, layout);
    const store = openStore(file);
    t.after(() => store.close());
    assert.equal(store.getTask(window, 1).title, "Renew the lease");
    assert.equal(rawVersion(file), CURRENT_VERSION, "the file itself is upgraded");

    assert.ok(existsSync(copy), "the copy before the update is there");
    assert.deepEqual(readCopy(t, copy), { version: layout, titles: ["Renew the lease"] });
    assert.equal(mode(copy), 0o600, "private to your user");
    assert.equal(mode(copiesFolder(folder)), 0o700, "the copies folder it made is private too");
    assert.deepEqual(readdirSync(copiesFolder(folder)), [BEFORE_UPDATE_COPY], "nothing half made is left");
  });
}

test("a new file gets no copy before an update", (t) => {
  const folder = scratchFolder(t);
  const store = openStore(join(folder, "tasks.db"));
  t.after(() => store.close());
  store.addTask(window, { title: "First" });
  assert.equal(existsSync(copiesFolder(folder)), false);
});

test("a file already at the current layout gets no copy before an update", (t) => {
  const folder = scratchFolder(t);
  const file = join(folder, "tasks.db");
  const first = openStore(file);
  first.addTask(window, { title: "First" });
  first.close();
  const again = openStore(file);
  t.after(() => again.close());
  assert.equal(existsSync(copiesFolder(folder)), false);
});

test("the next update that changes the layout replaces the copy: there is only ever one", (t) => {
  const { folder, file, copy } = oldFile(t, 5, "From the first update");
  openStore(file).close();
  assert.deepEqual(readCopy(t, copy), { version: 5, titles: ["From the first update"] });

  // The same place, at the next update: a file at an older layout again.
  for (const side of ["", "-wal", "-shm"]) rmSync(`${file}${side}`, { force: true });
  writeOld(file, 7, "From the second update");
  openStore(file).close();
  assert.deepEqual(readCopy(t, copy), { version: 7, titles: ["From the second update"] });
  assert.deepEqual(readdirSync(copiesFolder(folder)), [BEFORE_UPDATE_COPY]);
});

// A second program on the same file: store-child.ts's "add" opens the store
// when told to go, and adds one task.
const CHILD = join(import.meta.dirname, "store-child.ts");

function startChild(t: TestContext, folder: string, file: string, prefix: string) {
  const proc = spawn(process.execPath, [CHILD, "add", file, prefix, "1"], { env: childEnv(folder), stdio: ["pipe", "pipe", "pipe"] });
  t.after(() => void (proc.exitCode === null && proc.kill()));
  const lines: string[] = [];
  const waiters: (() => void)[] = [];
  createInterface({ input: proc.stdout }).on("line", (line) => {
    lines.push(line);
    for (const w of waiters.splice(0)) w();
  });
  const exited = new Promise<void>((resolve) => proc.on("exit", () => resolve()));
  const line = async (match: RegExp): Promise<string> => {
    for (;;) {
      const found = lines.find((l) => match.test(l));
      if (found !== undefined) return found;
      if (proc.exitCode !== null) throw new Error(`The program ended without saying ${match}`);
      await Promise.race([new Promise<void>((resolve) => waiters.push(resolve)), exited]);
    }
  };
  return { go: () => proc.stdin.end("go\n"), line, exited };
}

test("two programs opening a layout-7 file at the same moment leave one copy, at layout 7", { timeout: 60_000 }, async (t) => {
  const { folder, file, copy } = oldFile(t, 7);
  const children = ["alpha", "bravo"].map((p) => startChild(t, folder, file, p));
  await Promise.all(children.map((c) => c.line(/^ready$/)));
  for (const c of children) c.go();
  const results = await Promise.all(children.map(async (c) => JSON.parse(await c.line(/^\{/)) as { ids?: number[]; error?: string }));
  for (const r of results) assert.ok(r.ids, `a program failed: ${r.error}`);
  await Promise.all(children.map((c) => c.exited));

  assert.deepEqual(readdirSync(copiesFolder(folder)), [BEFORE_UPDATE_COPY], "one copy, nothing half made");
  assert.deepEqual(readCopy(t, copy), { version: 7, titles: ["Renew the lease"] });
  assert.equal(rawVersion(file), CURRENT_VERSION);
});

test("a program that finds the file already upgraded by another keeps the copy already there", (t) => {
  // Another program upgraded the file between this one's look at its version and its copy.
  const { file, copy } = oldFile(t, 7, "As it was");
  const store = openStore(file); // Upgrades it, leaving the copy at layout 7.
  t.after(() => store.close());
  store.addTask(window, { title: "Added after the update" });
  const late = new DatabaseSync(file);
  t.after(() => late.close());
  copyBeforeUpdate(late, file, 7); // It saw layout 7 before the other program upgraded the file.
  assert.deepEqual(readCopy(t, copy), { version: 7, titles: ["As it was"] }, "a copy at the current layout never replaces it");
  assert.deepEqual(readdirSync(join(file, "..", "copies")), [BEFORE_UPDATE_COPY]);

  // The same, with no copy there yet when it looked: the copy it writes is at the current layout, so it is dropped.
  rmSync(copy);
  copyBeforeUpdate(late, file, 7);
  assert.deepEqual(readdirSync(join(file, "..", "copies")), [], "no copy at the current layout is kept");
});

test("going back to a day's copy at the old layout keeps the copy before the update as it was", (t) => {
  // An update moved the file from layout 7 at 3pm: the copy before it holds both tasks.
  const { folder, file, copy } = oldFile(t, 7, "Morning task");
  const raw = new DatabaseSync(file);
  raw.exec("INSERT INTO tasks (title, status, origin_kind, origin_via, created_at, updated_at) VALUES ('Added at 2pm', 'open', 'you', 'window', '2026-11-01T14:00:00.000Z', '2026-11-01T14:00:00.000Z')");
  raw.close();
  openStore(file).close();
  assert.deepEqual(readCopy(t, copy), { version: 7, titles: ["Morning task", "Added at 2pm"] });

  // He goes back to that morning's daily copy, still at layout 7, and Brega opens it.
  for (const side of ["", "-wal", "-shm"]) rmSync(`${file}${side}`, { force: true });
  writeOld(file, 7, "Morning task");
  const store = openStore(file);
  t.after(() => store.close());
  assert.deepEqual(store.listTasks(window).map((task) => task.title), ["Morning task"], "the day's copy opens, upgraded");
  assert.equal(rawVersion(file), CURRENT_VERSION);
  assert.deepEqual(readCopy(t, copy), { version: 7, titles: ["Morning task", "Added at 2pm"] }, "the copy before the update is not written over");
  assert.deepEqual(readdirSync(copiesFolder(folder)), [BEFORE_UPDATE_COPY], "still one file");
});

test("a copy before an update that is missing its header or is not a tasks file is replaced", (t) => {
  const { folder, file, copy } = oldFile(t, 7);
  mkdirSync(copiesFolder(folder), { mode: 0o700 });
  writeFileSync(copy, "not a copy");
  openStore(file).close();
  assert.deepEqual(readCopy(t, copy), { version: 7, titles: ["Renew the lease"] });
});

test("a damaged old file is refused as a file that can't be opened, not with the copy's words", (t) => {
  const { folder, file, copy } = oldFile(t, 7);
  // One page of an index, overwritten: reading every page (as the copy does) finds it damaged.
  const raw = new DatabaseSync(file);
  const { pageno } = raw.prepare("SELECT pageno FROM dbstat WHERE name = 'tasks_by_status'").get() as { pageno: number };
  const pageSize = (raw.prepare("PRAGMA page_size").get() as { page_size: number }).page_size;
  raw.close();
  const bytes = readFileSync(file);
  bytes.fill(0xff, (pageno - 1) * pageSize, pageno * pageSize);
  writeFileSync(file, bytes);

  assert.throws(
    () => openStore(file),
    (e: unknown) => {
      assert.ok(!(e instanceof StoreError), `refused with the store's own words: ${(e as Error).message}`);
      const code = (e as { errcode?: number }).errcode ?? 0;
      assert.ok([11, 26].includes(code & 0xff), `SQLite says the file is damaged (code ${code})`);
      return true;
    },
  );
  assert.equal(rawVersion(file), 7, "nothing was upgraded");
  assert.equal(existsSync(copy), false, "no copy, and nothing half made");
  assert.deepEqual(readdirSync(copiesFolder(folder)), []);
});

/** That opening `file` is refused with `words`, through an existing kind of refusal, and the file is left at `layout` with its task. */
function refusedAndLeft(file: string, layout: number, words: string): void {
  assert.throws(
    () => openStore(file),
    (e: unknown) => e instanceof StoreError && e.code === "invalid" && e.message === words,
  );
  assert.equal(rawVersion(file), layout, "nothing was upgraded");
  const raw = new DatabaseSync(file, { readOnly: true });
  try {
    assert.deepEqual(raw.prepare("SELECT title FROM tasks").all().map((r) => r.title), ["Renew the lease"]);
  } finally {
    raw.close();
  }
}

test("when the copy can't be made (the copies folder is a file), nothing is upgraded and it says why in plain words", (t) => {
  const { folder, file } = oldFile(t, 7);
  const copies = copiesFolder(folder);
  writeFileSync(copies, "not a folder");
  refusedAndLeft(
    file,
    7,
    `Brega keeps a copy of your tasks before an update changes their file, and it couldn't make one, so your tasks were left as they were. ${copies} is a file, so the copy can't go there. Move that file away, then try again.`,
  );
  // Once it is moved away, the next open makes the copy and upgrades.
  rmSync(copies);
  openStore(file).close();
  assert.equal(rawVersion(file), CURRENT_VERSION);
  assert.equal(rawVersion(join(copies, BEFORE_UPDATE_COPY)), 7);
});

test("when the copy can't be written (no room, or no permission), nothing is upgraded and it says what to do", (t) => {
  // A full disk is stood in for by a copies folder nobody may write in: SQLite fails to write the copy either way.
  const { folder, file } = oldFile(t, 1);
  const copies = copiesFolder(folder);
  mkdirSync(copies, { mode: 0o500 });
  try {
    refusedAndLeft(
      file,
      1,
      `Brega keeps a copy of your tasks before an update changes their file, and it couldn't make one, so your tasks were left as they were. Make room on the disk, and check that you can write in ${copies}, then try again.`,
    );
    assert.deepEqual(readdirSync(copies), [], "nothing half made is left");
  } finally {
    chmodSync(copies, 0o700); // So the throwaway folder can be removed.
  }
});

test("the daily clean-up keeps 14 daily copies and never counts or removes the copy before an update", (t) => {
  const { folder, file } = oldFile(t, 7);
  const clock = fakeClock(new Date(2026, 10, 15, 12, 0));
  const store = openStore(file, { now: clock });
  t.after(() => store.close());
  const copies = copiesFolder(folder);
  const day = (n: number) => `tasks-2026-11-${String(n).padStart(2, "0")}.db`;
  for (let n = 1; n <= 15; n++) writeFileSync(join(copies, day(n)), "");
  // A half-made copy before an update, left by a program stopped two hours ago, and one being written now.
  const leftOld = join(copies, `${BEFORE_UPDATE_COPY}.4242.partial`);
  const inProgress = join(copies, `${BEFORE_UPDATE_COPY}.4343.partial`);
  writeFileSync(leftOld, "half");
  writeFileSync(inProgress, "half");
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
  utimesSync(leftOld, twoHoursAgo, twoHoursAgo);

  assert.equal(store.makeDailyCopy(), null, "today's daily copy is already there");
  const kept = Array.from({ length: 14 }, (_, i) => day(i + 2));
  assert.deepEqual(readdirSync(copies).sort(), [...kept, BEFORE_UPDATE_COPY, `${BEFORE_UPDATE_COPY}.4343.partial`].sort());
  assert.equal(rawVersion(join(copies, BEFORE_UPDATE_COPY)), 7);
});

test("doctor's line on the daily copies names the copy before an update when it is in order, and is otherwise word for word the same (Batch 27)", (t) => {
  const named = " Your tasks as they were before the last update that changed their file are there too, in tasks-before-update.db.";
  for (const dailies of [["tasks-2026-11-01.db", "tasks-2026-11-03.db"], []]) {
    const data = join(scratchFolder(t), "data");
    const copies = copiesFolder(data);
    mkdirSync(copies, { recursive: true });
    for (const name of dailies) writeFileSync(join(copies, name), "");
    const without = checkCopies(null, childEnv(data));
    writeFileSync(join(copies, BEFORE_UPDATE_COPY), "");
    writeFileSync(join(copies, `${BEFORE_UPDATE_COPY}.42.partial`), "");
    const expected = without.inOrder ? { ...without, says: without.says + named } : without;
    assert.deepEqual(checkCopies(null, childEnv(data)), expected);
  }
});

test("Help and the README name the copy before an update as the code does", () => {
  const readme = readFileSync(join(import.meta.dirname, "..", "README.md"), "utf8");
  assert.ok(HELP_BODY.includes(`An update that changes the file's layout first copies it there, as <code>${BEFORE_UPDATE_COPY}</code>.`), "Help's part on the file");
  assert.ok(HELP_BODY.includes("<p>To go back to a copy:</p>"), "Help's steps go back to either copy");
  assert.ok(readme.includes(`| \`copies/${BEFORE_UPDATE_COPY}\` in the data folder:`), "README's table");
  assert.ok(readme.includes(`first copies it to \`${BEFORE_UPDATE_COPY}\` in the same folder`), "README's sentence on copies");
  assert.ok(readme.includes(`(a day, or \`${BEFORE_UPDATE_COPY}\`)`), "README's steps to go back");
});

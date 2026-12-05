// The folder the tasks moved out of stays fenced (Batch 19, item 1). It
// still holds every task as it was, so while it exists a session nobody
// watches can't read or write it, as with the data folder, and it can't be
// where sessions work. The move names it in a file in the new data folder
// (former-folders), out of those sessions' reach. The file can only add to
// what is refused: a file that can't be read refuses the start rather than
// letting it go unfenced.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FORMER_FOLDERS_FILE, formerFolders, unwatchedArgs, unwatchedSettings } from "../src/launch/guard.ts";
import { namedWorkFolder, WORK_FOLDER_FILE } from "../src/launch/setup.ts";
import { scratchFolder } from "./helpers/scratch.ts";

/** A made-up home with a data folder, the folder the tasks moved out of, and a work folder. */
function home(t: TestContext) {
  const root = scratchFolder(t);
  const support = join(root, "Library", "Application Support");
  const data = join(support, "app.brega.tasks");
  const old = join(support, "the-first-id");
  const work = join(root, "desk");
  for (const folder of [data, old, join(old, "copies"), work]) mkdirSync(folder, { recursive: true });
  return { root, data, old, work, where: { work, home: root, heartbeats: [] } };
}

const name = (folder: string) => (path: string) => path === folder || path.startsWith(`${folder}/`);

test("a session nobody watches gets settings that refuse both folders, to its shell and its file tools", (t) => {
  const h = home(t);
  writeFileSync(join(h.data, FORMER_FOLDERS_FILE), `${h.old}\n`);
  const settings = unwatchedSettings(h.data, h.where);
  for (const folder of [h.data, h.old]) {
    assert.ok(settings.sandbox.filesystem.denyRead.includes(folder), `the shell can't read ${folder}`);
    assert.ok(settings.sandbox.filesystem.denyWrite.includes(folder), `the shell can't write ${folder}`);
    assert.ok(settings.permissions.deny.includes(`Read(/${folder}/**)`), `the file tools can't read ${folder}`);
    assert.ok(settings.permissions.deny.includes(`Edit(/${folder}/**)`), `the file tools can't write ${folder}`);
  }
  // The same through the arguments the launcher passes.
  const passed = JSON.parse(unwatchedArgs(h.data, h.where)[4]!);
  assert.deepEqual(passed, settings);
});

test("without the file, the settings are what they were: only the data folder", (t) => {
  const h = home(t);
  const settings = unwatchedSettings(h.data, h.where);
  assert.equal(settings.sandbox.filesystem.denyRead.filter(name(h.old)).length, 0);
  assert.ok(settings.sandbox.filesystem.denyRead.includes(h.data));
  assert.deepEqual(formerFolders(h.data), []);
});

test("blank lines are let through, and several folders are each fenced", (t) => {
  const h = home(t);
  const another = join(h.root, "older");
  writeFileSync(join(h.data, FORMER_FOLDERS_FILE), `\n${h.old}\n\n${another}\n`);
  assert.deepEqual(formerFolders(h.data), [h.old, another]);
  const { denyRead } = unwatchedSettings(h.data, h.where).sandbox.filesystem;
  assert.ok(denyRead.includes(h.old) && denyRead.includes(another));
});

test("a list that can't be read refuses the start rather than leave the old folder unfenced", (t) => {
  const h = home(t);
  writeFileSync(join(h.data, FORMER_FOLDERS_FILE), "not/a/full/path\n");
  assert.throws(() => unwatchedSettings(h.data, h.where), /isn't a full path/);
  writeFileSync(join(h.data, FORMER_FOLDERS_FILE), `${h.old}/*\n`);
  assert.throws(() => unwatchedSettings(h.data, h.where), /can't be guarded exactly/);
  const h2 = home(t);
  mkdirSync(join(h2.data, FORMER_FOLDERS_FILE));
  assert.throws(() => unwatchedSettings(h2.data, h2.where), /isn't a plain file/);
});

test("a planted former folder can't be a work folder, nor a folder inside it or a link to it", (t) => {
  const h = home(t);
  writeFileSync(join(h.data, FORMER_FOLDERS_FILE), `${h.old}\n`);
  const link = join(h.root, "a-link");
  symlinkSync(h.old, link);
  for (const folder of [h.old, join(h.old, "copies"), link]) {
    writeFileSync(join(h.data, WORK_FOLDER_FILE), `${folder}\n`);
    assert.equal(namedWorkFolder(h.data, h.root), null, folder);
  }
  // Any other folder in the home folder is still fine.
  writeFileSync(join(h.data, WORK_FOLDER_FILE), `${h.work}\n`);
  assert.equal(namedWorkFolder(h.data, h.root), h.work);
  // And before the move named it, the old folder was a folder like any other.
  const before = home(t);
  writeFileSync(join(before.data, WORK_FOLDER_FILE), `${before.old}\n`);
  assert.equal(namedWorkFolder(before.data, before.root), before.old);
});

test("a list that can't be read means no work folder, so a hand-off doesn't start", (t) => {
  const h = home(t);
  writeFileSync(join(h.data, WORK_FOLDER_FILE), `${h.work}\n`);
  writeFileSync(join(h.data, FORMER_FOLDERS_FILE), "not/a/full/path\n");
  assert.equal(namedWorkFolder(h.data, h.root), null);
});

// Which files a link in the notes may open (Batch 9, item 8): documents only,
// opened for reading. Nothing Finder would run gets a link: an app or any
// other folder, a script, a command file, an installer, a workflow, a disk
// image, a web page, a file set to run, a symbolic link or a Finder alias.
// Every file here is made in a throwaway folder; nothing is opened.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { documentKind, fullPath, isMarkdown, judgeFile } from "../src/links/files.ts";
import { APP_NAME } from "../src/name.ts";
import { scratchFolder } from "./helpers/scratch.ts";

const HOME = "/Users/someone";

test("~/ is the home folder and / starts a full path; anything else, or a path that reads one way and goes another, is no path", () => {
  assert.equal(fullPath("~/docs/spec.md", HOME), "/Users/someone/docs/spec.md");
  assert.equal(fullPath("~/docs/spec.md", `${HOME}/`), "/Users/someone/docs/spec.md");
  assert.equal(fullPath("/Users/someone/docs/My Plan.md", HOME), "/Users/someone/docs/My Plan.md");
  assert.equal(fullPath("~/docs/spec.md", null), null, "with no home folder, ~ names nothing");
  assert.equal(fullPath("/docs/spec.md", null), "/docs/spec.md");
  for (const written of ["docs/spec.md", "./spec.md", "../spec.md", "~bob/spec.md", "~", "spec.md", "/a/../etc/x.md", "/a/./x.md", "/a//x.md", "~/a/", "/", "~/../x.md"]) {
    assert.equal(fullPath(written, HOME), null, written);
  }
});

test("a plain document opens, its kind in any case: Markdown, text, PDF, pictures, Office and iWork files", (t) => {
  const folder = scratchFolder(t);
  for (const name of ["spec.md", "NOTES.MD", "a.markdown", "list.txt", "report.pdf", "photo.JPG", "shot.png", "budget.xlsx", "letter.docx", "deck.pptx", "data.csv", "plan.pages"]) {
    const file = join(folder, name);
    writeFileSync(file, "# words\n");
    assert.deepEqual(judgeFile(file), { ok: true }, name);
  }
  assert.ok(isMarkdown("/x/spec.md") && isMarkdown("/x/A.Markdown"));
  assert.ok(!isMarkdown("/x/spec.txt") && !isMarkdown("/x/md"));
});

test("every kind Finder would run, or that unpacks, installs or runs code, is refused by its name", (t) => {
  const folder = scratchFolder(t);
  const kinds = [
    // Apps and scripts.
    "Calculator.app", "run.command", "run.tool", "setup.sh", "setup.zsh", "do.py", "do.rb", "do.pl", "do.js", "Thing.jar",
    "do.scpt", "do.applescript", "Clean.workflow", "Clean.action", "Do.shortcut", "Settings.terminal",
    // Installers, disk images, archives, settings that install themselves.
    "Install.pkg", "Install.mpkg", "Disk.dmg", "Files.zip", "Files.xip", "Profile.mobileconfig", "Saver.saver", "Pane.prefPane", "Font.ttf",
    // Shortcuts to elsewhere, and pages that run their own code.
    "Site.webloc", "Place.inetloc", "File.fileloc", "Link.url", "page.html", "page.htm", "drawing.svg",
    // Office files that can hold macros, calendar and contact files that add themselves.
    "old.doc", "old.xls", "old.ppt", "macro.docm", "macro.xlsm", "invite.ics", "card.vcf",
    // Sounds: the Mac's own app for them, Music, can add one to your library as it opens it.
    "song.mp3", "memo.m4a", "clip.wav", "SONG.MP3",
    // No kind at all, and look-alikes of a document's name.
    "README", "report.md.app", "report.md ", "report.pdf.command",
  ];
  for (const name of kinds) {
    const file = join(folder, name);
    writeFileSync(file, "text\n");
    assert.deepEqual(judgeFile(file), { ok: false, why: `isn't a kind of document ${APP_NAME} opens` }, name);
    assert.equal(documentKind(file), null, name);
  }
});

test("a folder is refused, an app's included, even one named like a document", (t) => {
  const folder = scratchFolder(t);
  const app = join(folder, "Calculator.app");
  mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
  writeFileSync(join(app, "Contents", "MacOS", "Calculator"), "");
  const named = join(folder, "notes.md");
  mkdirSync(named);
  for (const path of [app, named, folder]) assert.deepEqual(judgeFile(path), { ok: false, why: "is a folder, or an app" }, path);
});

test("a document set to run as a program is refused", (t) => {
  const folder = scratchFolder(t);
  for (const mode of [0o755, 0o744, 0o654, 0o645]) {
    const file = join(folder, `run-${mode.toString(8)}.md`);
    writeFileSync(file, "#!/bin/sh\necho hi\n");
    chmodSync(file, mode);
    assert.deepEqual(judgeFile(file), { ok: false, why: "is set to run as a program" }, mode.toString(8));
  }
});

test("a symbolic link is refused, wherever it points; a folder above that is a link is fine", (t) => {
  const folder = scratchFolder(t);
  const real = join(folder, "real.md");
  writeFileSync(real, "# real\n");
  const app = join(folder, "Thing.app");
  mkdirSync(app);
  symlinkSync(real, join(folder, "to-a-document.md"));
  symlinkSync(app, join(folder, "to-an-app.md"));
  symlinkSync(join(folder, "nowhere"), join(folder, "to-nothing.md"));
  for (const name of ["to-a-document.md", "to-an-app.md", "to-nothing.md"]) {
    assert.deepEqual(judgeFile(join(folder, name)), { ok: false, why: "is a link to another file" }, name);
  }
  // A folder of notes reached through a link to a folder kept elsewhere: the files in it open.
  mkdirSync(join(folder, "kept-elsewhere"));
  writeFileSync(join(folder, "kept-elsewhere", "note.md"), "# note\n");
  symlinkSync(join(folder, "kept-elsewhere"), join(folder, "notes"));
  assert.deepEqual(judgeFile(join(folder, "notes", "note.md")), { ok: true });
});

test("a Finder alias is refused, by the bookmark it holds or by a resource fork, whatever its name", (t) => {
  const folder = scratchFolder(t);
  // What an alias made by Finder starts with: its bookmark ("book", then "mark").
  const bookmark = join(folder, "alias-to-an-app.md");
  writeFileSync(bookmark, Buffer.concat([Buffer.from("book\0\0\0\0mark\0\0\0\0", "latin1"), Buffer.alloc(32, 1)]));
  assert.deepEqual(judgeFile(bookmark), { ok: false, why: "is a shortcut to another file" });
  // An alias of older Macs keeps where it points in the file's resource fork.
  const forked = join(folder, "forked.md");
  writeFileSync(forked, "");
  execFileSync("/usr/bin/xattr", ["-wx", "com.apple.ResourceFork", "0001020304", forked]);
  assert.deepEqual(judgeFile(forked), { ok: false, why: "is a shortcut to another file" });
  // A document that only starts with the word is fine.
  for (const [name, text] of [["bookmarks.md", "bookmarks I keep\n"], ["book.txt", "book"], ["alis.md", "alison's notes\n"]]) {
    writeFileSync(join(folder, name!), text!);
    assert.deepEqual(judgeFile(join(folder, name!)), { ok: true }, name);
  }
});

test("a file that isn't there, or isn't a file at all, is refused", (t) => {
  const folder = scratchFolder(t);
  assert.deepEqual(judgeFile(join(folder, "gone.md")), { ok: false, why: "isn't there" });
  assert.deepEqual(judgeFile("/dev/null"), { ok: false, why: "isn't a document" });
  const fifo = join(folder, "pipe.md");
  execFileSync("/usr/bin/mkfifo", [fifo]);
  assert.deepEqual(judgeFile(fifo), { ok: false, why: "isn't a document" });
});

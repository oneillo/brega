// Every link and picture in the files a stranger reads first resolves
// (Batch 14, item 4): a file in the repo is there, a #part is a heading of
// the same file, and a web address is a well-formed https one (its form
// only: no network). The README's pictures are few, small and in docs/,
// and docs/ holds nothing else. None of these files sends a reader to the
// project's private notes, and a place left for the owner to fill in is one
// marked line.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const FILES = ["README.md", "CONTRIBUTING.md", "SECURITY.md", "dependencies.md"];
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

/** The text outside code blocks, where links are links. */
const prose = (text: string) => text.replace(/```[\s\S]*?```/g, "");

/** Every [words](target) and ![words](target), with whether it is a picture. */
function links(text: string): { target: string; picture: boolean }[] {
  return [...prose(text).matchAll(/(!?)\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => ({ target: m[2]!, picture: m[1] === "!" }));
}

/** A heading's #part, as GitHub makes it: lower case, punctuation out, spaces to hyphens. */
const slug = (heading: string) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .replace(/ /g, "-");

const parts = (text: string) => new Set([...prose(text).matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1]!)));

test("every link in the README, CONTRIBUTING, SECURITY and dependencies.md resolves", () => {
  let seen = 0;
  for (const file of FILES) {
    const text = read(file);
    for (const { target } of links(text)) {
      seen++;
      if (/^[a-z]+:/i.test(target)) {
        const url = new URL(target);
        assert.equal(url.protocol, "https:", `${file}: ${target} is https`);
        assert.ok(url.hostname.includes("."), `${file}: ${target} has a real host name`);
        continue;
      }
      const [path, part] = target.split("#") as [string, string | undefined];
      if (path === "") {
        assert.ok(parts(text).has(part!), `${file}: #${part} is a heading in it`);
        continue;
      }
      const local = normalize(join(ROOT, dirname(file), decodeURIComponent(path)));
      assert.ok(local.startsWith(ROOT), `${file}: ${target} stays in the repo`);
      assert.ok(existsSync(local), `${file}: ${target} is there`);
      if (part) assert.ok(parts(readFileSync(local, "utf8")).has(part), `${file}: #${part} is a heading of ${path}`);
    }
  }
  assert.ok(seen >= 10, "the links were found");
});

test("the README has at most four pictures, each a small PNG in docs/, and docs/ holds only those", () => {
  const pictures = links(read("README.md")).filter((l) => l.picture).map((l) => l.target);
  assert.ok(pictures.length >= 1 && pictures.length <= 4, `one to four pictures (found ${pictures.length})`);
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const picture of pictures) {
    assert.match(picture, /^docs\/[a-z0-9-]+\.png$/, `${picture} is a PNG in docs/`);
    const file = join(ROOT, picture);
    assert.ok(readFileSync(file).subarray(0, 8).equals(PNG), `${picture} is a PNG`);
    assert.ok(statSync(file).size < 150_000, `${picture} is small`);
  }
  assert.deepEqual(readdirSync(join(ROOT, "docs")).filter((f) => !f.startsWith(".")).sort(), pictures.map((p) => p.slice("docs/".length)).sort());
});

test("no file a stranger reads first sends them to the project's private notes", () => {
  const PRIVATE = /\b(spec\.md|roadmap\.md|clean-room-log\.md|context\.md|CLAUDE\.md|security-review\.md|review\/)/;
  for (const file of FILES) {
    const found = PRIVATE.exec(read(file));
    assert.equal(found, null, `${file} names ${found?.[1]}`);
  }
});

test("a place left for the owner to fill in is a line of its own that says what is needed", () => {
  // Made from parts, so this file isn't itself a place the public copy's check finds still to fill in.
  const MARK = ["FILL IN", "BEFORE PUBLISHING:"].join(" ");
  for (const file of FILES) {
    for (const line of read(file).split("\n")) {
      if (!line.includes(MARK)) continue;
      assert.ok(line.startsWith(MARK), `${file}: the mark starts its line`);
      assert.ok(line.slice(MARK.length).trim().length > 10, `${file}: it says what is needed`);
    }
  }
});

test("none of these files has an em dash", () => {
  const EM_DASH = String.fromCharCode(0x2014);
  for (const file of FILES) assert.ok(!read(file).includes(EM_DASH), file);
});

// Finding links in a task's notes (Batch 9, item 8): which stretches of the
// notes become links, and that each one's text is exactly where it goes.
// A task's words can come from an agent, an email or a web page, so every
// look-alike here is refused and stays plain text. Paths go to a judge that
// stands in for the disk (the real one is in links-files.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { buttonsFor, findLinks, LONGEST_ADDRESS, LONGEST_PATH, MOST_BUTTONS, MOST_LINKS, MOST_PATHS, webTarget, type Found } from "../src/links/find.ts";
import { LIMITS } from "../src/store/inputs.ts";

/** A judge for paths that knows only these (as written), and writes down what it was asked. */
function disk(...files: string[]) {
  const asked: string[] = [];
  const judge = (written: string) => (asked.push(written), files.includes(written) ? `/full${written.replace(/^~/, "/home")}` : null);
  return { judge, asked };
}

const noFiles = () => null;
const texts = (found: Found[]) => found.map((f) => f.text);
const ch = (code: number) => String.fromCodePoint(code);

test("an https or http address is a link: its text exactly as written, and where it goes as the browser gets it", () => {
  const notes = "Read https://example.com/guide and HTTP://Example.COM/Old.\nThe spec: https://en.wikipedia.org/wiki/Foo_(bar), then (https://example.com/a?b=1#c).";
  const found = findLinks(notes, noFiles);
  assert.deepEqual(texts(found), [
    "https://example.com/guide",
    "HTTP://Example.COM/Old",
    "https://en.wikipedia.org/wiki/Foo_(bar)",
    "https://example.com/a?b=1#c",
  ]);
  for (const link of found) {
    assert.equal(link.kind, "web");
    assert.equal(notes.slice(link.start, link.end), link.text, "start and end are where it is in the notes");
  }
  assert.equal(found[1]!.target, "http://example.com/Old", "http stays http");
  assert.equal(found[0]!.target, "https://example.com/guide");
});

test("no other kind of address is looked for: file, javascript, data, mail, apps, callbacks", () => {
  const notes = [
    "file:///etc/hosts",
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "mailto:someone@example.com",
    "ftp://example.com/file",
    "ssh://host",
    "obsidian://open?vault=x",
    "vscode://file/Users/x",
    "x-apple.systempreferences:com.apple.preference.security",
    "shortcuts://run-shortcut?name=Delete",
    "tel:5551234",
    "corillo://open?path=/x.md",
    "httpss://example.com",
    "hxxps://example.com",
    "https:example.com",
    "https:/example.com",
  ].join("\n");
  assert.deepEqual(findLinks(notes, noFiles), []);
});

test("a Markdown label stays text beside the address, so a label never stands in for where a link goes", () => {
  const notes = "[the bank](https://evil.example/login) and [https://good.example](https://evil.example/2)";
  const found = findLinks(notes, noFiles);
  assert.deepEqual(texts(found), ["https://evil.example/login", "https://good.example", "https://evil.example/2"]);
  assert.deepEqual(
    found.map((f) => f.target),
    ["https://evil.example/login", "https://good.example/", "https://evil.example/2"],
    "each link's text is its own address, the label's included",
  );
});

test("an address that reads one way and goes another is refused, and stays text", () => {
  const refused = [
    // A name and a password before the host: it reads "bank.com", it goes to evil.com.
    "https://bank.com@evil.com/",
    "https://bank.com:secure@evil.com/",
    // Letters from other alphabets that look like ours (Cyrillic a in apple).
    `https://${ch(0x430)}pple.com/`,
    // A host the browser reads as another.
    "https://%65vil.com/",
    "http://0x7f.1/",
    "http://2130706433/",
    "https:///evil.com",
    "https://example.com:443/",
    // A backslash, which a browser reads as a slash.
    "https://evil.com\\.example.com/",
    "https://evil.com\\@example.com/",
    // Hidden characters in it (text kept from before the store took them out).
    `https://exa${ch(0x200b)}mple.com/`,
    `https://example.com/${ch(0x202e)}fdp.exe`,
    `https://example.com/${ch(0xe0041)}`,
    `https://example.com/a${ch(0x2066)}b`,
    // Marks a browser treats in its own way.
    "https://example.com/{x}",
    "https://example.com/a|b",
    // Too long to read whole.
    `https://example.com/${"a".repeat(LONGEST_ADDRESS)}`,
  ];
  for (const address of refused) {
    assert.equal(webTarget(address), null, address);
    assert.deepEqual(findLinks(`See ${address} now`, noFiles), [], address);
  }
  // Written in its "xn--" form, it is shown and goes as written.
  assert.equal(webTarget("https://xn--pple-43d.com/"), "https://xn--pple-43d.com/");
  // A port, an address by number and a dotted name are fine.
  assert.equal(webTarget("http://localhost:3000/x"), "http://localhost:3000/x");
  assert.equal(webTarget("http://192.168.1.10/"), "http://192.168.1.10/");
});

test("a direction mark before an address doesn't make a link of a reversed one", () => {
  // The store takes these out of new text; text from before Batch 5 may still have them.
  const reversed = `Pay ${ch(0x202e)}moc.elpmaxe//:sptth${ch(0x202c)} today`;
  assert.deepEqual(findLinks(reversed, noFiles), []);
  const wrapped = `Pay ${ch(0x202e)}https://example.com/${ch(0x202c)} today`;
  assert.deepEqual(findLinks(wrapped, noFiles), [], "the mark at its end makes it refused");
});

test("only a path that starts with / or ~/ is handed to the disk: never a relative one or another user's ~", () => {
  const { judge, asked } = disk("/Users/x/plan.md", "~/notes/plan.md");
  const notes = "Read /Users/x/plan.md, then ~/notes/plan.md.\nNot notes/plan.md, ./plan.md, ../plan.md, ~bob/plan.md, or and/or 1/2.";
  const found = findLinks(notes, judge);
  assert.deepEqual(texts(found), ["/Users/x/plan.md", "~/notes/plan.md"]);
  assert.deepEqual(asked, ["/Users/x/plan.md", "~/notes/plan.md"], "nothing else was looked up");
  assert.equal(found[1]!.target, "/full/home/notes/plan.md", "where it goes is what the judge said");
  assert.ok(found.every((f) => f.kind === "file"));
});

test("a path that isn't a file the judge allows stays text", () => {
  const { judge } = disk();
  assert.deepEqual(findLinks("Run /Applications/Calculator.app or ~/bin/wipe.command", judge), []);
});

test("a path with spaces is a link when it is alone on its line, with or without a list mark or quotes", () => {
  const files = ["~/My Notes/plan for 2027.md", "/Users/x/Big Folder/report.pdf", "~/Docs/a b.md"];
  const { judge } = disk(...files);
  const notes = ["~/My Notes/plan for 2027.md", "- /Users/x/Big Folder/report.pdf", "1. `~/Docs/a b.md`", "In a sentence ~/Docs/a b.md is cut at the space."].join("\n");
  const found = findLinks(notes, judge);
  assert.deepEqual(texts(found), files);
  assert.deepEqual(found.map((f) => f.ownLine), [true, true, true]);
  for (const link of found) assert.equal(notes.slice(link.start, link.end), link.text);
});

test("marks around a path or address that end a sentence or close a bracket are not part of it", () => {
  const { judge } = disk("/a/b.md", "~/c.md", "/d.md");
  const found = findLinks('See /a/b.md. Or (~/c.md), or "/d.md"; or <https://example.com/x>! [x](https://example.com/y)', judge);
  assert.deepEqual(texts(found), ["/a/b.md", "~/c.md", "/d.md", "https://example.com/x", "https://example.com/y"]);
});

test("a path inside an address is part of the address, not a link of its own", () => {
  const { judge, asked } = disk("/x/y.md");
  const found = findLinks("https://example.com/x/y.md", judge);
  assert.deepEqual(texts(found), ["https://example.com/x/y.md"]);
  assert.deepEqual(asked, []);
});

test("a link alone on its line is marked for a button; one inside a sentence isn't", () => {
  const { judge } = disk("~/docs/spec.md");
  const notes = [
    "Review the spec and comment.",
    "~/docs/spec.md",
    "- https://example.com/one",
    "<https://example.com/two>",
    "[The design](https://example.com/three)",
    "**https://example.com/four**",
    "Background: https://example.com/five has more.",
    "https://example.com/six and https://example.com/seven",
  ].join("\n");
  const own = Object.fromEntries(findLinks(notes, judge).map((f) => [f.text, f.ownLine]));
  assert.deepEqual(own, {
    "~/docs/spec.md": true,
    "https://example.com/one": true,
    "https://example.com/two": true,
    "https://example.com/three": true,
    "https://example.com/four": true,
    "https://example.com/five": false,
    "https://example.com/six": false,
    "https://example.com/seven": false,
  });
});

test("buttons: the links alone on their line, once each, in order, at most three", () => {
  const notes = ["https://example.com/a", "Inline https://example.com/b here", "https://example.com/a", "https://example.com/c", "https://example.com/d", "https://example.com/e"].join("\n");
  const buttons = buttonsFor(findLinks(notes, noFiles));
  assert.equal(MOST_BUTTONS, 3);
  assert.deepEqual(texts(buttons), ["https://example.com/a", "https://example.com/c", "https://example.com/d"]);
});

test("one task's notes give at most 100 links, and look up at most 200 paths on the disk", () => {
  const many = Array.from({ length: MOST_LINKS + 50 }, (_, i) => `https://example.com/${i}`).join("\n");
  assert.equal(findLinks(many, noFiles).length, MOST_LINKS);
  let asked = 0;
  const paths = Array.from({ length: MOST_PATHS + 50 }, (_, i) => `/nothing/${i}.md`).join(" ");
  findLinks(paths, () => (asked++, null));
  assert.equal(asked, MOST_PATHS);
});

test("notes with no links, or empty notes, give none", () => {
  assert.deepEqual(findLinks("", noFiles), []);
  assert.deepEqual(findLinks("Call the plumber about the leak, 3/4 done.", noFiles), []);
});

test("a line or paragraph separator, or a carriage return, inside a line never stops the finder: the links around it are found", () => {
  // The store turns these into line breaks since Batch 5; notes kept before then may still hold them.
  for (const odd of [ch(0x2028), ch(0x2029), "\r"]) {
    const { judge } = disk("/a/b.md", "/My Notes/plan.md");
    const notes = `See https://example.com/a${odd}and /a/b.md${odd}then\n/My Notes/plan.md${odd}x\n- \`/My Notes/plan.md${odd}\`\n${odd}`;
    const found = findLinks(notes, judge);
    assert.deepEqual(texts(found), ["https://example.com/a", "/a/b.md"], `with U+${odd.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`);
  }
});

/** How long finding the links in `notes` takes, in milliseconds: the best of three. */
function timed(notes: string): number {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    findLinks(notes, noFiles);
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

/**
 * The time one call takes, the best of three rounds of `runs` calls each. One
 * call on a few thousand characters takes a few hundredths of a millisecond,
 * too short for the clock to measure alone.
 */
function timedEach(notes: string, runs: number): number {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    for (let n = 0; n < runs; n++) findLinks(notes, noFiles);
    best = Math.min(best, (performance.now() - start) / runs);
  }
  return best;
}

test("finding the links takes time in step with the notes' length, whatever they hold: marks after an address, long runs of spaces", () => {
  // Shapes that once took four times as long for twice the text.
  const shapes = (n: number) => ({
    "an address and closing brackets": `https://example.com/a${")".repeat(n)}`,
    "a path and closing brackets": `/a/b.md${"]".repeat(n)}`,
    "an address and full stops": `https://example.com/a${".".repeat(n)}`,
    "a path, spaces and a letter": `/a${" ".repeat(n)}x`,
    "spaces and a letter": `${" ".repeat(n)}x`,
    "a list mark, spaces and a path": `-${" ".repeat(n)}/a b.md`,
  });
  // The same work at two sizes: four times the text may take some more than four times as long, never sixteen.
  const small = shapes(2_000);
  const large = shapes(8_000);
  // Each measured over enough calls to take a few milliseconds a round.
  for (const name of Object.keys(small) as (keyof typeof small)[]) {
    const a = timedEach(small[name], 200);
    const b = timedEach(large[name], 50);
    assert.ok(b < a * 8, `${name}: ${b.toFixed(3)} ms for 8,000 characters, ${a.toFixed(3)} ms for 2,000`);
  }
  // At the notes' limit, each shape well under the time one redraw may take.
  for (const [name, notes] of Object.entries(shapes(LIMITS.notes - 30))) {
    const ms = timed(notes);
    assert.ok(ms < 200, `${name}: ${ms.toFixed(0)} ms at ${notes.length} characters`);
  }
});

test("an address or path longer than the longest link, with or without marks after it, stays text, and nothing inside it is a link", () => {
  const { judge, asked } = disk();
  const address = `https://example.com/${"a".repeat(LONGEST_ADDRESS)}.https://example.com/b`;
  assert.deepEqual(findLinks(`${address}))))`, judge), []);
  const longest = `https://example.com/${"a".repeat(LONGEST_ADDRESS - 20)}`;
  assert.deepEqual(texts(findLinks(`${longest}.`, noFiles)), [longest], "the longest address, then a full stop, is a link");
  findLinks(`/${"a/".repeat(LONGEST_PATH)}b.md))) and /c.md`, judge);
  assert.deepEqual(asked, ["/c.md"], "the long path wasn't looked up");
});

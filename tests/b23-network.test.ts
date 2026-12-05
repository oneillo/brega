// CLAUDE.md: "Nothing listens on the network. The connector talks over stdio
// inside each session. No port, no socket of its own, no sync." spec.md says
// the same. This reads the app's own code (src/, bin/, scripts/) and what the
// build makes (dist/*.cjs), as text and never run, and fails if any of it
// brings in Node's network modules or Electron's own `net`, or calls
// `.listen(` (Batch 23, B23-22). Tests aren't read: this one names them all.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scratchFolder } from "./helpers/scratch.ts";

const ROOT = join(import.meta.dirname, "..");

/** Node's modules that open a port or talk over the network. */
const MODULES = ["net", "http", "https", "http2", "dgram", "tls"];

const q = `["'\`]`;
/** Each way a file can reach one of them, with what it is called when found. */
const PATTERNS: [string, RegExp][] = [
  // require("net"), require("node:net"), import("node:https"), from "dgram", import "tls".
  ...MODULES.map((m): [string, RegExp] => [`the module ${m}`, new RegExp(`(?:require\\s*\\(\\s*|import\\s*\\(\\s*|from\\s*|import\\s+)${q}(?:node:)?${m}${q}`)]),
  // Electron's own `net`: in the source, `import { app, net } from "electron"` or
  // `const { net } = require("electron")`; in the build, `import_electron.net`.
  ["Electron's net", /(?:import|const|let|var)\s*\{[^}]*\bnet\b[^}]*\}\s*(?:from\s*|=\s*require\s*\(\s*)["'`]electron["'`]/],
  ["Electron's net", /require\s*\(\s*["'`]electron["'`]\s*\)\s*\.\s*net\b/],
  ["Electron's net", /\bimport_electron\d*\.net\b/],
  ["a call to listen", /\.listen\s*\(/],
  // The web calls Node and Electron give without an import (the reviewer's R-2).
  ["a web request", /\bfetch\s*\(/],
  ["a web socket or event stream", /\bnew\s+(?:WebSocket|EventSource)\b/],
];

/** Every file under a folder, as a path from `root`. */
function filesUnder(root: string, rel: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    const path = `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...filesUnder(root, path));
    else if (entry.isFile()) out.push(path);
  }
  return out;
}

/** What is read: the code's folders whole, and the build's programs. */
function readFiles(root: string): string[] {
  const files = ["src", "bin", "scripts"].filter((d) => existsSync(join(root, d))).flatMap((d) => filesUnder(root, d));
  const dist = join(root, "dist");
  if (existsSync(dist)) files.push(...readdirSync(dist).filter((f) => f.endsWith(".cjs")).map((f) => `dist/${f}`));
  return files;
}

/** Each file that reaches the network, as "file: what". */
function networkIn(root: string): { files: string[]; found: string[] } {
  const files = readFiles(root);
  const found: string[] = [];
  for (const file of files) {
    const bytes = readFileSync(join(root, file));
    if (bytes.includes(0)) continue; // Not text.
    const text = bytes.toString("utf8");
    for (const [what, pattern] of PATTERNS) if (pattern.test(text)) found.push(`${file}: ${what}`);
  }
  return { files, found: [...new Set(found)] };
}

test("nothing in the app's code or its build brings in a network module or Electron's net, or listens", () => {
  // ./check builds dist/ before the tests, as the window tests need it; without it this would read only half.
  assert.ok(existsSync(join(ROOT, "dist", "main.cjs")), "dist/ is built (./check builds it before the tests)");
  const { files, found } = networkIn(ROOT);
  assert.ok(files.some((f) => f.startsWith("src/")) && files.some((f) => f.startsWith("bin/")) && files.some((f) => f.startsWith("scripts/")), "the code's folders were read");
  for (const program of ["main", "connector", "cli", "pane", "setup"]) assert.ok(files.includes(`dist/${program}.cjs`), `the built ${program} was read`);
  assert.deepEqual(found, []);
});

test("it finds each way in when one is planted, in the source and in the build", (t) => {
  const folder = scratchFolder(t);
  for (const dir of ["src/connector", "bin", "scripts", "dist"]) mkdirSync(join(folder, dir), { recursive: true });
  writeFileSync(join(folder, "src/connector/a.ts"), 'import { createServer } from "node:net";\n');
  writeFileSync(join(folder, "src/connector/b.ts"), 'import * as web from "https";\n');
  writeFileSync(join(folder, "src/connector/c.ts"), 'import { app, net, shell } from "electron";\n');
  writeFileSync(join(folder, "src/connector/d.ts"), 'server.listen(0);\n');
  writeFileSync(join(folder, "src/connector/f.ts"), 'await fetch("https://example.com");\n');
  writeFileSync(join(folder, "scripts/g.mjs"), 'const s = new WebSocket("wss://example.com");\n');
  writeFileSync(join(folder, "src/connector/fine.ts"), 'import { join } from "node:path";\nconst network = "netting"; // "http" in a word is fine.\n');
  writeFileSync(join(folder, "bin/tool"), '#!/bin/sh\nnode -e \'require("dgram")\'\n');
  writeFileSync(join(folder, "scripts/e.mjs"), 'const tls = await import("node:tls");\n');
  writeFileSync(join(folder, "dist/main.cjs"), 'var import_electron = require("electron");\nimport_electron.net.request("x");\nvar h = require("http");\n');
  writeFileSync(join(folder, "dist/main.cjs.map"), 'require("http")\n'); // Maps aren't programs: not read.
  assert.deepEqual(networkIn(folder).found.sort(), [
    "bin/tool: the module dgram",
    "dist/main.cjs: Electron's net",
    "dist/main.cjs: the module http",
    "scripts/e.mjs: the module tls",
    "scripts/g.mjs: a web socket or event stream",
    "src/connector/a.ts: the module net",
    "src/connector/b.ts: the module https",
    "src/connector/c.ts: Electron's net",
    "src/connector/d.ts: a call to listen",
    "src/connector/f.ts: a web request",
  ]);
});

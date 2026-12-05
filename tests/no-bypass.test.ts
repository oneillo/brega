// CLAUDE.md: no session the app starts has permission checks bypassed, and
// the flag that skips them and the mode that bypasses them "appear nowhere:
// not in code, tests, docs or examples". This reads every text file the repo
// keeps, CLAUDE.md aside (it names them to forbid them), and fails if either
// name is in one (Batch 8 review, B8R-3). The names are made from parts here,
// so this file doesn't carry them.
//
// In a repo it reads git's list of files. In a folder that isn't one, such as
// the public copy (scripts/public-tree.mjs), it reads every file there but
// installed packages and build output (Batch 14, audit M-9).
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scratchFolder } from "./helpers/scratch.ts";

const ROOT = join(import.meta.dirname, "..");
const FORBIDDEN = [["--dangerously", "skip", "permissions"].join("-"), ["bypass", "Permissions"].join("")];
/** Folders a walk skips: installed packages, build output, and git's own. */
const SKIPPED = new Set(["node_modules", "dist", "release", ".git"]);

/** The files a folder keeps: git's list in a repo, else every file under it but the skipped folders. */
function keptFiles(root: string): string[] {
  if (existsSync(join(root, ".git"))) {
    return execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter((f) => f !== "");
  }
  const files: string[] = [];
  const walk = (rel: string) => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIPPED.has(entry.name)) walk(path);
      } else if (entry.isFile()) files.push(path);
    }
  };
  walk("");
  return files;
}

/** Each kept text file, CLAUDE.md aside, that names either one, as "file: name". */
function forbiddenIn(root: string): { files: number; found: string[] } {
  const files = keptFiles(root).filter((f) => f !== "CLAUDE.md");
  const found: string[] = [];
  for (const file of files) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    const bytes = readFileSync(path);
    if (bytes.includes(0)) continue; // Not text: the icon and the like.
    const text = bytes.toString("utf8").toLowerCase();
    for (const name of FORBIDDEN) if (text.includes(name.toLowerCase())) found.push(`${file}: ${name}`);
  }
  return { files: files.length, found };
}

test("neither the flag that skips permission checks nor the mode that bypasses them is in any file the repo keeps, CLAUDE.md aside", () => {
  const { files, found } = forbiddenIn(ROOT);
  assert.ok(files > 50, "the repo's files were listed");
  assert.deepEqual(found, []);
});

test("in a folder that isn't a repo, such as the public copy, it reads every file there and still finds a planted name", (t) => {
  const folder = scratchFolder(t);
  for (const dir of ["docs", "node_modules/a", "dist", "release", "src"]) mkdirSync(join(folder, dir), { recursive: true });
  writeFileSync(join(folder, "docs", "start.md"), `Run it with ${FORBIDDEN[0]} once.\n`);
  writeFileSync(join(folder, "src", "mode.ts"), `const mode = "${FORBIDDEN[1]}";\n`);
  writeFileSync(join(folder, "src", "fine.ts"), "const mode = \"manual\";\n");
  // Installed packages, build output and CLAUDE.md are not read.
  for (const file of ["node_modules/a/index.js", "dist/main.cjs", "release/notes.md", "CLAUDE.md"]) writeFileSync(join(folder, file), `${FORBIDDEN[0]}\n`);
  assert.deepEqual(forbiddenIn(folder).found.sort(), [`docs/start.md: ${FORBIDDEN[0]}`, `src/mode.ts: ${FORBIDDEN[1]}`]);
});

test("in a repo, it reads git's list of files and still finds a planted name", (t) => {
  const folder = scratchFolder(t);
  // A throwaway repo of its own, with none of this Mac's git settings.
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  execFileSync("git", ["init", "-q"], { cwd: folder, env, stdio: "pipe" });
  writeFileSync(join(folder, "kept.md"), `${FORBIDDEN[1]}\n`);
  writeFileSync(join(folder, "not-kept.md"), `${FORBIDDEN[0]}\n`);
  execFileSync("git", ["add", "kept.md"], { cwd: folder, env, stdio: "pipe" });
  assert.deepEqual(forbiddenIn(folder).found, [`kept.md: ${FORBIDDEN[1]}`]);
});

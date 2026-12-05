// Batch 27, Part A: the read of the Tasks tab's groups and their totals
// (src/store/tasks-tab.ts) is the window's own, like approving and Review's
// looking (tests/store-doors.test.ts). This walks the imports of everything
// the command line and the connector load, whatever exists when it runs,
// and fails if any of it can reach that file; and the store's own interface
// doesn't load it either.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const SRC = join(ROOT, "src");
const DOOR = join(SRC, "store", "tasks-tab.ts");

const tsFiles = (folder: string): string[] =>
  existsSync(folder)
    ? readdirSync(folder, { recursive: true, encoding: "utf8" })
        .map((name) => join(folder, name))
        .filter((path) => path.endsWith(".ts") && statSync(path).isFile())
    : [];

/** Every file of this project that `start` loads, directly or not: static, re-exports, dynamic with a fixed name, and require. */
function reach(start: string): Set<string> {
  const seen = new Set<string>();
  const queue = [start];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    for (const pattern of [/\bfrom\s*["']([^"']+)["']/g, /\bimport\s*\(?\s*["']([^"']+)["']/g, /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g]) {
      for (const m of text.matchAll(pattern)) {
        if (!m[1]!.startsWith(".")) continue;
        const target = resolve(dirname(file), m[1]!);
        assert.ok(existsSync(target), `${relative(ROOT, file)} imports ${m[1]}, which isn't there`);
        queue.push(target);
      }
    }
  }
  return seen;
}

test("the window reaches the groups' read, and the walk would see it", () => {
  assert.ok(existsSync(DOOR));
  assert.ok(reach(join(SRC, "main", "views.ts")).has(DOOR));
  assert.ok(reach(DOOR).has(join(SRC, "store", "open.ts")));
});

test("nothing the command line, the connector or the store's own interface loads reaches the groups' read", () => {
  const starts = [...tsFiles(join(SRC, "cli")), ...tsFiles(join(SRC, "connector"))];
  const launcher = join(ROOT, "bin", "tasks");
  if (existsSync(launcher)) starts.push(launcher);
  assert.ok(starts.length > 5, "the command line and the connector were found");
  for (const name of ["index.ts", "open.ts", "groups.ts", "db.ts", "access.ts"]) starts.push(join(SRC, "store", name));
  for (const start of starts) assert.ok(!reach(start).has(DOOR), `${relative(ROOT, start)} can reach ${relative(SRC, DOOR)}`);
});

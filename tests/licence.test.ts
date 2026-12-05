// The code is under the MIT licence (decision T12), and the repo says so in a
// LICENSE file that matches package.json (Batch 6).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("..", import.meta.url);

test("the repo has an MIT LICENSE that matches package.json", () => {
  const licence = readFileSync(new URL("LICENSE", root), "utf8");
  assert.match(licence, /^MIT License\n\nCopyright \(c\) 2026 /);
  assert.match(licence, /Permission is hereby granted, free of charge/);
  assert.equal(JSON.parse(readFileSync(new URL("package.json", root), "utf8")).license, "MIT");
});

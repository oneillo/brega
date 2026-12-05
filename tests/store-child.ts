// A second program that uses the same tasks file, for
// tests/store-database.test.ts. Run with Node:
//
//   add <file> <prefix> <count>  Says "ready", waits for a line on its input,
//                                then opens the store (making the file if
//                                need be) and adds <count> tasks. Prints
//                                {"ids":[...]} or {"error":"<code>"}.
//   hold <file> <ms>             Takes the file's write lock, writes a
//                                task titled "held" inside it, says
//                                "locked", holds it <ms>, commits, says
//                                "released".

import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { openStore, StoreError } from "../src/store/index.ts";

const [mode, file, ...rest] = process.argv.slice(2);
if (!file) throw new Error("Usage: store-child.ts add|hold <file> ...");

if (mode === "add") {
  const prefix = rest[0] ?? "task";
  const count = Number(rest[1] ?? 1);
  process.stdout.write("ready\n");
  const input = createInterface({ input: process.stdin });
  input.once("line", () => {
    input.close();
    process.stdin.destroy(); // Nothing more to read: let the program end when done.
    try {
      const store = openStore(file);
      const ids: number[] = [];
      for (let n = 0; n < count; n++) ids.push(store.addTask({ kind: "you", via: "command line" }, { title: `${prefix} ${n}` }).id);
      store.close();
      process.stdout.write(`${JSON.stringify({ ids })}\n`);
    } catch (e) {
      process.stdout.write(`${JSON.stringify({ error: e instanceof StoreError ? e.code : String(e) })}\n`);
      process.exitCode = 1;
    }
  });
} else if (mode === "hold") {
  const db = new DatabaseSync(file);
  db.exec("BEGIN IMMEDIATE");
  db.prepare(
    "INSERT INTO tasks (title, status, origin_kind, origin_via, created_at, updated_at) VALUES ('held', 'open', 'you', 'command line', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
  ).run();
  process.stdout.write("locked\n");
  setTimeout(() => {
    db.exec("COMMIT");
    db.close();
    process.stdout.write("released\n");
  }, Number(rest[0] ?? 1000));
} else {
  throw new Error(`Unknown mode ${mode}`);
}

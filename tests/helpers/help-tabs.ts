// The tabs' keys as Help's Keys part names them, worked out from the keys
// table, so Help's tests follow the table (Batch 36 put Decisions between
// Review and Done).
import assert from "node:assert/strict";
import { ALL_KEYS, keyWords } from "../../src/renderer/keys/table.ts";

/** The tabs' keys and names, in the tabs' order, from the keys table: "Command-1, Command-2 and Command-3" and "Tasks, Review and Done". */
export function tabKeys(): { keys: string; tabs: string } {
  const order = ["show-tasks", "show-review", "show-decisions", "show-done"];
  const tabs = order.flatMap((c) => ALL_KEYS.filter((k) => k.command === c));
  assert.ok(tabs.length >= 3, "Tasks, Review and Done at least");
  const inWords = (items: string[]) => `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
  return { keys: inWords(tabs.map((k) => keyWords(k.accelerator))), tabs: inWords(tabs.map((k) => k.label)) };
}

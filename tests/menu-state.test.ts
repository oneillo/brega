// The Task menu's state is read the same way by the bridge and by the main
// process: every fact is there, and each is yes only when it is exactly true.
import test from "node:test";
import assert from "node:assert/strict";
import { menuStateOf } from "../src/window/contract.ts";

const FIELDS = ["open", "row", "waiting", "startOff", "finished", "empty", "review"] as const;

test("the Task menu's state has every fact, each yes only when it is exactly true", () => {
  assert.deepEqual(Object.keys(menuStateOf({})).sort(), [...FIELDS].sort(), "every fact, with nothing extra");
  for (const field of FIELDS) {
    for (const value of [true, false, undefined, null, 1, "true", "yes", {}, [true]]) {
      const state = menuStateOf({ [field]: value });
      const expected = Object.fromEntries(FIELDS.map((f) => [f, f === field && value === true]));
      assert.deepEqual(state, expected, `${field}: ${JSON.stringify(value)}`);
    }
  }
  // Only the facts it knows are kept: anything else the page sends is left out.
  assert.equal(Object.keys(menuStateOf({ open: true, extra: true } as Record<string, unknown>)).length, FIELDS.length);
});

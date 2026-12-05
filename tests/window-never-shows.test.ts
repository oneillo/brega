// A test run never puts a window on the screen, even when the app's own
// code asks a window to show itself or come forward without first checking
// that it runs hidden.
import test from "node:test";
import assert from "node:assert/strict";
import { launchApp } from "./helpers/window.ts";

test("in a hidden run, a window asked directly to show or come forward stays hidden and unfocused", async (t) => {
  const { app } = await launchApp(t);
  // Fully see-through and click-through, in case the window ever does show.
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    w.setOpacity(0);
    w.setIgnoreMouseEvents(true);
  });
  // The quietest first, so a broken run stops before anything could take focus.
  for (const call of ["showInactive", "moveTop", "show", "focus"] as const) {
    const state = await app.evaluate(({ BrowserWindow }, name) => {
      const w = BrowserWindow.getAllWindows()[0]!;
      w[name]();
      return { visible: w.isVisible(), focused: w.isFocused() };
    }, call);
    assert.deepEqual(state, { visible: false, focused: false }, `after ${call}()`);
  }
});
